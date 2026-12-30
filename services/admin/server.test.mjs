import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createDirStorage } from "../shared/dirStorage.mjs";
import { createGpStore } from "../shared/gpStore.mjs";
import {
  SESSION_COOKIE,
  createGoogleKeys,
  parseAllowlist,
  parseCookies,
  readSession,
  signSession,
  verifyGoogleIdToken,
} from "../shared/auth.mjs";
import { countLiveOpens, createAdminHandler, createGithubPrs, dayRange, histPercentile, loadBucketMs, percentile, summarizeGacha, summarizeLoads, summarizeReading, summarizeStage, summarizeTabEnds, summarizeViewer } from "./server.mjs";

const NOW = Date.UTC(2026, 11, 10, 12);
const clock = () => NOW;
const CLIENT_ID = "123-abc.apps.googleusercontent.com";
const allowlist = parseAllowlist(" Me@Example.com, other@example.com ,");
assert.deepEqual([...allowlist], ["me@example.com", "other@example.com"]);

// ---- ID tokens: a fake Google key pair and JWKS ----
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
let jwksFetches = 0;
const getKey = createGoogleKeys({
  clock,
  fetchImpl: async () => {
    jwksFetches++;
    return { ok: true, headers: new Headers({ "cache-control": "public, max-age=20000" }), json: async () => ({ keys: [jwk] }) };
  },
});
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function idToken(over = {}, { kid = "k1", alg = "RS256", key = privateKey } = {}) {
  const claims = {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "1",
    email: "me@example.com",
    email_verified: true,
    iat: NOW / 1000 - 10,
    exp: NOW / 1000 + 3600,
    ...over,
  };
  const head = `${b64({ alg, kid, typ: "JWT" })}.${b64(claims)}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}
const check = (token) => verifyGoogleIdToken(token, { clientId: CLIENT_ID, allowlist, getKey, clock });

assert.equal(await check(idToken()), "me@example.com");
assert.equal(await check(idToken({ email: "OTHER@example.com" })), "other@example.com");
await assert.rejects(check(idToken({ email: "intruder@example.com" })), /not allowed/);
await assert.rejects(check(idToken({ aud: "someone-elses-client" })), /audience/);
await assert.rejects(check(idToken({ iss: "https://evil.example.com" })), /issuer/);
await assert.rejects(check(idToken({ exp: NOW / 1000 - 3600 })), /expired/);
await assert.rejects(check(idToken({ email_verified: false })), /verified/);
await assert.rejects(check(idToken({}, { alg: "HS256" })), /alg/);
const { privateKey: otherKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
await assert.rejects(check(idToken({}, { key: otherKey })), /signature/);
// a signed token whose payload was edited afterwards
const [h, , sig] = idToken().split(".");
await assert.rejects(check(`${h}.${b64({ email: "intruder@example.com", aud: CLIENT_ID })}.${sig}`), /signature/);
await assert.rejects(check("nope"), /JWT/);
const before = jwksFetches;
await assert.rejects(check(idToken({}, { kid: "rotated" })), /unknown key/); // refetched once for it
assert.equal(jwksFetches, before + 1);

// ---- sessions ----
const SECRET = "s".repeat(40);
const cookie = signSession("me@example.com", SECRET, { clock });
assert.equal(readSession(cookie, SECRET, allowlist, { clock }), "me@example.com");
assert.equal(readSession(cookie, "t".repeat(40), allowlist, { clock }), null); // another secret
assert.equal(readSession(cookie, SECRET, parseAllowlist("other@example.com"), { clock }), null); // taken off the list
assert.equal(readSession(cookie, SECRET, allowlist, { clock: () => NOW + 8 * 86_400_000 }), null); // expired
const [body, mac] = cookie.split(".");
const forged = Buffer.from(JSON.stringify({ email: "other@example.com", exp: NOW / 1000 + 999 })).toString("base64url");
assert.equal(readSession(`${forged}.${mac}`, SECRET, allowlist, { clock }), null);
assert.equal(readSession(`${body}.`, SECRET, allowlist, { clock }), null);
assert.deepEqual(parseCookies("a=1; hasu_admin=x.y; b=2"), { a: "1", hasu_admin: "x.y", b: "2" });

// ---- log summaries ----
assert.deepEqual(dayRange(3, NOW), ["2026-12-08", "2026-12-09", "2026-12-10"]);

const req = (ts, live, referer) => ({ timestamp: ts, httpRequest: { requestUrl: `https://x.run.app/live/${live}/index.json?v=1`, referer } });
const opens = countLiveOpens(
  [
    req("2026-12-10T01:00:00Z", "fes-20250629", "https://coolguy5530.github.io/hasu-web-reader/live.html?live=fes-20250629"),
    req("2026-12-10T02:00:00Z", "fes-20250629", "https://coolguy5530.github.io/"),
    req("2026-12-09T02:00:00Z", "wm-20251124", "https://coolguy5530.github.io/"),
    req("2026-12-10T03:00:00Z", "fes-20250629", "http://localhost:5242/live.html"), // dev traffic: counted by site only
  ],
  2,
  NOW
);
assert.deepEqual(opens.lives, { "fes-20250629": 2, "wm-20251124": 1 });
assert.deepEqual(opens.sites, { "coolguy5530.github.io": 3, "local dev (localhost)": 1 });
assert.deepEqual(opens.days.map((d) => d.opens), [1, 2]);

// load reports (#197): p50/p95 of the loads that showed, the ones that left counted apart
assert.equal(percentile([], 50), null);
assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
assert.equal(percentile([5, 1, 3, 2, 4], 95), 5);
const lr = (ts, over) => ({
  timestamp: ts,
  jsonPayload: { event: "load-report", page: "story", id: "103-ep1-part1", outcome: "shown", device: "phone", net: "4g", ...over },
});
const loads = summarizeLoads(
  [
    lr("2026-12-10T01:00:00Z", { ms: 2000, kinds: { js: { n: 4, bytes: 1_800_000 }, costume: { n: 3, ms: 900, end: 1800, bytes: 40e6 } }, astc: true }),
    lr("2026-12-10T02:00:00Z", { ms: 4000, kinds: { js: { n: 4, bytes: 0 }, costume: { n: 3, ms: 2000, end: 3800, bytes: 30e6 } }, stalls: 2 }),
    lr("2026-12-09T02:00:00Z", { ms: 9000, device: "desktop", net: "unknown" }),
    lr("2026-12-10T03:00:00Z", { ms: 15000, outcome: "left" }),
    lr("2026-12-10T03:00:00Z", { ms: 30000, outcome: "hidden" }), // backgrounded meanwhile: counted, not timed
    lr("2026-12-10T03:00:00Z", { page: "live", id: "fes-20250629", ms: 6000 }),
    { timestamp: "2026-12-10T03:00:00Z", jsonPayload: { event: "admin-login" } },
  ],
  2,
  NOW
);
assert.deepEqual(Object.keys(loads).sort(), ["live", "story"]);
const story = loads.story;
assert.equal(story.loads, 5);
assert.equal(story.left, 1);
assert.equal(story.hidden, 1);
assert.equal(story.shown, 3);
assert.deepEqual([story.n, story.p50, story.p95], [3, 4000, 9000]);
assert.deepEqual(story.groups[0], { device: "phone", net: "4g", left: 1, n: 2, p50: 2000, p95: 4000 });
assert.deepEqual(story.cache.cold, { n: 1, p50: 2000, p95: 2000 });
assert.deepEqual(story.cache.warm, { n: 1, p50: 4000, p95: 4000 });
// 2 days in 3-hour buckets: the visits fall in two of them
assert.equal(loadBucketMs(2), 3 * 3_600_000);
assert.equal(loadBucketMs(7), 6 * 3_600_000);
assert.equal(story.step, 3 * 3_600_000);
assert.equal(story.series.length, 16);
assert.deepEqual(story.series.filter((b) => b.n).map((b) => [new Date(b.t).toISOString(), b.n]), [["2026-12-09T00:00:00.000Z", 1], ["2026-12-10T00:00:00.000Z", 2]]);
assert.deepEqual(story.points.map(([t, ms, d]) => [ms, d]), [[9000, "d"], [2000, "p"], [4000, "p"]]);
assert.deepEqual(story.ids, [{ id: "103-ep1-part1", n: 3, p50: 4000, p95: 9000 }]);
assert.deepEqual(story.kinds.costume, { n: 2, ms: 900, end: 1800, bytes: 30e6 });
assert.equal(story.astc, 1);
assert.equal(story.stalled, 1);

// tab ends (src/tabEnds.ts) against the visits of the same classes
const te = (ts, over) => ({ timestamp: ts, jsonPayload: { event: "tab-end", page: "story", device: "phone", os: "ios", browser: "safari", ...over } });
const ends = summarizeTabEnds([
  lr("2026-12-10T01:00:00Z", { ms: 2000, os: "ios", browser: "safari" }),
  lr("2026-12-10T02:00:00Z", { ms: 2000, os: "ios", browser: "safari" }),
  lr("2026-12-10T02:00:00Z", { ms: 2000, device: "desktop", os: "windows", browser: "chrome" }),
  te("2026-12-10T01:30:00Z", { how: "killed", id: "105-ep6-part6", line: 86, ranS: 1200, gapS: 2, parts: 2 }),
  te("2026-12-10T01:40:00Z", { how: "killed", id: "105-ep6-part6", ranS: 600, gapS: 4, parts: 1 }),
  te("2026-12-10T01:50:00Z", { how: "killed-hidden", ranS: 30, gapS: 900 }),
  te("2026-12-10T02:10:00Z", { how: "discarded", device: "desktop", os: "windows", browser: "chrome", heapMB: 400 }),
  te("2026-12-10T02:20:00Z", { how: "teleported" }),
  te("2026-12-10T02:20:00Z", { how: "toString" }),
  lr("2026-12-10T02:30:00Z", { ms: 2000 }), // a client from before tab ends: no browser, not a visit here
]);
assert.deepEqual(Object.keys(ends), ["story"]);
assert.equal(ends.story.visits, 3);
assert.deepEqual(ends.story.ends, { killed: 2, "killed-hidden": 1, discarded: 1 });
assert.deepEqual(ends.story.groups[0], { device: "phone", os: "ios", browser: "safari", visits: 2, killed: 2, "killed-hidden": 1, discarded: 0 });
assert.deepEqual(ends.story.groups[1], { device: "desktop", os: "windows", browser: "chrome", visits: 1, killed: 0, "killed-hidden": 0, discarded: 1 });
assert.deepEqual(ends.story.killed, { ranS: 600, gapS: 2, heapMB: null, parts: 1 });
assert.deepEqual(ends.story.ids, [{ id: "105-ep6-part6", n: 2 }]);
assert.equal(ends.story.recent.length, 4);
assert.equal(ends.story.recent[0].how, "discarded"); // newest first

// read reports: a page load's last report per part counts; the curve is over readers who started at line 1
const rr = (s, n, over) => ({ jsonPayload: { event: "read-report", s, n, part: "103-ep1-part1", lines: 100, start: 1, device: "phone", ...over } });
const reading = summarizeReading([
  rr("aaaaaaaa", 1, { max: 10, secs: 60 }),
  rr("aaaaaaaa", 3, { max: 100, secs: 600 }), // the same reader, later: finished
  rr("aaaaaaaa", 2, { max: 50, secs: 300 }),
  rr("bbbbbbbb", 1, { max: 30, secs: 120, device: "desktop" }),
  rr("cccccccc", 1, { max: 80, start: 60, secs: 90 }), // opened mid-part by a link: not in the curve
  rr("aaaaaaaa", 1, { part: "103-ep1-part2", max: 5, lines: 50, secs: 20 }), // the same page load, the next part
]);
assert.equal(reading.readers, 4);
const p1 = reading.parts[0];
assert.deepEqual([p1.part, p1.readers, p1.fromStart, p1.finished, p1.reach], ["103-ep1-part1", 3, 2, 1, 0.8]);
assert.equal(p1.minutes, 2);
assert.deepEqual(p1.curve.slice(0, 5), [1, 1, 1, 1, 0.5]);
assert.equal(p1.curve[10], 0.5);
assert.deepEqual(reading.devices.desktop, { readers: 1, finished: 0, reach: 0.3 });

// viewer reports: visits are the reports without a crash; a crash report goes to the crash list only; localhost is left out
const zeros = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));
const vr = (over, t = "2026-12-10T05:00:00Z") => ({
  timestamp: t,
  jsonPayload: {
    event: "viewer-report", site: "hasu-beta-57nolsptda-uc.a.run.app", page: "characters", device: "phone", secs: 100,
    bg: zeros(["story", "room", "transparent", "none", "own"]), ownUploads: 0,
    fails: zeros(["background", "room", "ownOpen", "ownStore", "sceneSave", "sceneLoad"]), crash: null, ...over,
  },
});
const vw = summarizeViewer([
  vr({ bg: { story: 3, room: 1, transparent: 0, none: 0, own: 1 }, ownUploads: 2, secs: 300 }),
  vr({ bg: { story: 1, room: 0, transparent: 2, none: 0, own: 0 }, fails: { background: 1, room: 0, ownOpen: 0, ownStore: 0, sceneSave: 0, sceneLoad: 0 }, device: "desktop", secs: 60 }),
  vr({ secs: 20, site: "coolguy5530.github.io" }),
  vr({ crash: "TypeError: boom", secs: 40 }, "2026-12-10T05:10:00Z"),
  vr({ crash: "RangeError: older" }, "2026-12-10T04:00:00Z"),
  vr({ bg: { story: 50 } , site: "localhost" }),
  { timestamp: "2026-12-10T05:00:00Z", jsonPayload: { event: "read-report" } },
]);
assert.equal(vw.visits, 3);
assert.deepEqual(vw.devices, { phone: 2, desktop: 1 });
assert.deepEqual(vw.sites, { "hasu-beta-57nolsptda-uc.a.run.app": 2, "coolguy5530.github.io": 1 });
assert.equal(vw.secs, 60);
assert.deepEqual(vw.bg.story, { picks: 4, visits: 2 });
assert.deepEqual(vw.bg.transparent, { picks: 2, visits: 1 });
assert.deepEqual(vw.bg.none, { picks: 0, visits: 0 });
assert.deepEqual([vw.uploads, vw.uploaders], [2, 1]);
assert.deepEqual(vw.fails.background, { count: 1, visits: 1 });
assert.deepEqual(vw.fails.sceneLoad, { count: 0, visits: 0 });
assert.equal(vw.crashCount, 2);
assert.deepEqual(vw.crashes.map((c) => c.message), ["TypeError: boom", "RangeError: older"]); // newest first
assert.equal(vw.crashes[0].secs, 40);

// stage reports: each run's last report (highest n), by outcome, device, stage, song and card; failures newest first
const sr = (over, timestamp = "2026-12-25T05:00:00Z") => ({
  timestamp,
  jsonPayload: {
    event: "stage-report", page: "stage", site: "hasu-beta-57nolsptda-uc.a.run.app", s: "aaaaaaaa", n: 1, outcome: "cleared",
    mode: "standard", stage: 103010101, song: 103102, deck: [10115014, 10205014], device: "phone", loadMs: 4000,
    frames: 6000, secs: 100, slow: 60, long: 0, t: 106, ...over,
  },
});
const st = summarizeStage([
  sr({ n: 0, outcome: "playing" }),
  sr({ n: 2 }), // run a: cleared
  sr({ s: "bbbbbbbb", outcome: "missed", loadMs: 8000, deck: [10115014], long: 2 }),
  sr({ s: "cccccccc", outcome: "load-failed", step: "chart", error: "HTTP 404", loadMs: undefined, frames: undefined, secs: undefined, t: undefined, deck: undefined }, "2026-12-25T04:00:00Z"),
  sr({ s: "dddddddd", outcome: "killed", device: "desktop", loadMs: 2000, song: 303101, stage: 103010102, t: 40 }, "2026-12-25T06:00:00Z"),
  sr({ s: "eeeeeeee", outcome: "left-loading", loadMs: 900 }),
  sr({ s: "ffffffff", site: "localhost" }),
  // killed while it loaded: a failure, not a started run
  sr({ s: "hhhhhhhh", outcome: "killed", phase: "loading", device: "tablet", stage: 9, song: 9, loadMs: undefined, deck: undefined }, "2026-12-25T04:30:00Z"),
  // a tie in n: the newer (listed first) stays
  sr({ s: "gggggggg", n: 3, outcome: "killed", device: "tablet", stage: 9, song: 9, loadMs: undefined, deck: undefined }, "2026-12-25T07:00:00Z"),
  sr({ s: "gggggggg", n: 3, outcome: "playing", device: "tablet", stage: 9, song: 9, glLost: true, loadMs: undefined, deck: undefined }, "2026-12-25T06:59:00Z"),
  { timestamp: "2026-12-25T05:00:00Z", jsonPayload: { event: "viewer-report", page: "characters" } },
]);
assert.equal(st.runs, 7);
assert.equal(st.started, 4);
assert.deepEqual([st.devices.tablet.runs, st.devices.tablet.started, st.devices.tablet.killed], [2, 1, 1]);
assert.deepEqual([st.failed, st.troubled], [4, 0]); // (the tied run's older report had the lost context)
assert.deepEqual([st.outcomes.cleared, st.outcomes.missed, st.outcomes["load-failed"], st.outcomes.killed, st.outcomes["left-loading"], st.outcomes.playing], [1, 1, 1, 3, 1, 0]);
assert.deepEqual([st.loadP50, st.loadP95], [4000, 8000]); // a load that failed or was left isn't a load time
assert.deepEqual(st.devices.phone, { runs: 4, started: 2, cleared: 1, missed: 1, loadP50: 4000, loadP95: 8000, timed: 2, fps: 60, slow: 0.01, long: 1, reloaded: 0, killed: 0 });
assert.equal(st.devices.desktop.killed, 1);
assert.deepEqual(st.songs[0], { id: 103102, runs: 2, cleared: 1, missed: 1 });
assert.deepEqual(st.stages[0], { id: 103010101, mode: "standard", runs: 2, cleared: 1, missed: 1 });
assert.deepEqual(st.cards[0], { id: 10115014, runs: 3 });
assert.equal(st.failureCount, 4);
assert.deepEqual(st.failures.map((f) => f.outcome), ["killed", "killed", "killed", "load-failed"]); // newest first
assert.equal(st.failures[2].phase, "loading");
assert.equal(st.failures[3].step, "chart");

// merged PRs from GitHub: the window's merged ones, newest first; paging stops once a page ends before the window
let ghCalls = 0;
const ghPage = (prs) => ({ ok: true, json: async () => prs });
const mergedPrs = createGithubPrs({
  fetchImpl: async (u) => {
    ghCalls++;
    assert.match(u, /pulls\?state=closed&sort=updated/);
    return ghPage([
      { number: 4, title: "into a side branch", html_url: "u4", base: { ref: "vr-spike" }, merged_at: "2026-12-10T06:00:00Z", updated_at: "2026-12-10T06:00:00Z" },
      { number: 3, title: "c", html_url: "u3", base: { ref: "main" }, merged_at: "2026-12-10T05:00:00Z", updated_at: "2026-12-10T05:00:00Z" },
      { number: 2, title: "closed unmerged", html_url: "u2", base: { ref: "main" }, merged_at: null, updated_at: "2026-12-10T04:00:00Z" },
      { number: 1, title: "a", html_url: "u1", base: { ref: "main" }, merged_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" },
    ]);
  },
});
assert.deepEqual(await mergedPrs(NOW - 2 * 86_400_000), [{ number: 3, title: "c", url: "u3", mergedAt: "2026-12-10T05:00:00Z" }]);
assert.equal(ghCalls, 1);

// a GitHub failure is shown, not thrown, and not asked again for 10 minutes
let ghFails = 0;
const ghDown = createAdminHandler({
  project: "p", clientId: CLIENT_ID, allowlist, sessionSecret: "s".repeat(40), logEntries: async () => [], series: async () => [], getKey, clock,
  mergedPrs: async () => {
    ghFails++;
    throw new Error("GitHub pulls: HTTP 403");
  },
});
const ghSession = { cookie: `${SESSION_COOKIE}=${signSession("me@example.com", "s".repeat(40), { clock })}` };
const callLoads = () => new Promise((resolve) => {
  const r = Readable.from([]);
  Object.assign(r, { method: "GET", url: "/api/loads?days=1", headers: { host: "admin.run.app", ...ghSession } });
  let out = "";
  ghDown(r, { writeHead() {}, end(c = "") { out += c; resolve(JSON.parse(out)); } });
});
assert.deepEqual((await callLoads()).prs, { error: "GitHub pulls: HTTP 403" });
await callLoads();
assert.equal(ghFails, 1);

// ---- the handler ----
const handler = createAdminHandler({
  project: "p",
  clientId: CLIENT_ID,
  allowlist,
  sessionSecret: SECRET,
  logEntries: async () => [],
  series: async () => [],
  getKey,
  clock,
});

const invoke = (opts) => invokeWith(handler, opts);
function invokeWith(handler, { method = "GET", url = "/", headers = {}, body } = {}) {
  const r = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === "string" ? body : JSON.stringify(body))]);
  Object.assign(r, { method, url, headers: { host: "admin.run.app", ...headers } });
  let status = 200;
  let hdrs = {};
  let out = "";
  const res = {
    headersSent: false,
    writeHead(code, h2 = {}) {
      status = code;
      hdrs = Object.fromEntries(Object.entries(h2).map(([k, v]) => [k.toLowerCase(), String(v)]));
      this.headersSent = true;
    },
    end(chunk = "") {
      out += chunk;
    },
  };
  return handler(r, res).then(() => ({ status, headers: hdrs, body: out, json: () => JSON.parse(out) }));
}
const json = { "content-type": "application/json" };

// the page is public (it's only the sign-in), with a strict CSP and the client id filled in
const page = await invoke({ url: "/" });
assert.equal(page.status, 200);
assert.ok(page.body.includes(`data-client-id="${CLIENT_ID}"`));
assert.ok(page.body.includes('data-dev-login=""'));
assert.ok(!page.body.includes('data-tab="shares"'));
assert.match(page.headers["content-security-policy"], /frame-ancestors 'none'/);
assert.equal(page.headers["x-robots-tag"], "noindex, nofollow");

// everything under /api needs a session
for (const url of ["/api/me", "/api/overview", "/api/loads", "/api/reading", "/api/gacha", "/api/viewer", "/api/stage", "/api/events"]) assert.equal((await invoke({ url })).status, 401, url);

// sign-in: a good token for an allowed address sets a Secure, HttpOnly, SameSite=Strict cookie
const bad = await invoke({ method: "POST", url: "/auth/google", headers: json, body: { credential: idToken({ email: "intruder@example.com" }) } });
assert.equal(bad.status, 403);
assert.equal(bad.headers["set-cookie"], undefined);
assert.equal((await invoke({ method: "POST", url: "/auth/google", headers: { ...json, origin: "https://evil.example.com" }, body: { credential: idToken() } })).status, 403);
assert.equal((await invoke({ method: "POST", url: "/auth/google", headers: { "content-type": "text/plain" }, body: { credential: idToken() } })).status, 403);
const good = await invoke({ method: "POST", url: "/auth/google", headers: { ...json, origin: "https://admin.run.app" }, body: { credential: idToken() } });
assert.equal(good.status, 200);
const setCookie = good.headers["set-cookie"];
for (const attr of ["HttpOnly", "SameSite=Strict", "Secure", "Path=/"]) assert.ok(setCookie.includes(attr), attr);
const session = { cookie: setCookie.split(";")[0] };
assert.ok(session.cookie.startsWith(`${SESSION_COOKIE}=`));
// the dev sign-in doesn't exist unless enabled, and never off localhost
assert.equal((await invoke({ method: "POST", url: "/auth/dev", headers: json, body: {} })).status, 404);

const me = await invoke({ url: "/api/me", headers: session });
assert.equal(me.json().email, "me@example.com");
const ov = (await invoke({ url: "/api/overview?days=2", headers: session })).json();
assert.equal(ov.liveOpens.days.length, 2);
assert.equal(ov.quota, undefined);
assert.equal(ov.shares, undefined);
assert.equal(ov.cf, null); // no Cloudflare analytics token: no R2 part
// with one: the window asked for, and a failed read is the part's error, not the page's
let cfAsked = null;
const withCf = (traffic) => createAdminHandler({ project: "p", clientId: CLIENT_ID, allowlist, sessionSecret: SECRET, logEntries: async () => [], series: async () => [], getKey, clock, cloudflare: { traffic } });
const cfOv = (await invokeWith(withCf(async (q) => ((cfAsked = q), { blocks: { total: 0 } })), { url: "/api/overview?days=3", headers: session })).json();
assert.deepEqual(cfOv.cf, { blocks: { total: 0 } });
assert.equal(cfAsked.to - cfAsked.from, 3 * 86_400_000);
const cfDown = (await invokeWith(withCf(async () => { throw new Error("Cloudflare GraphQL: HTTP 503"); }), { url: "/api/overview?days=3", headers: session })).json();
assert.match(cfDown.cf.error, /HTTP 503/);
assert.equal(cfDown.liveOpens.days.length, 3);
const ld = (await invoke({ url: "/api/loads?days=3", headers: session })).json();
assert.equal(ld.days, 3);
assert.deepEqual(ld.pages, {});
assert.deepEqual(ld.prs, []);
const gc = (await invoke({ url: "/api/gacha?days=3", headers: session })).json();
assert.equal(gc.days, 3);
assert.deepEqual(gc.sites, {});
const rd = (await invoke({ url: "/api/reading?days=3", headers: session })).json();
assert.equal(rd.readers, 0);
const vwApi = (await invoke({ url: "/api/viewer?days=60", headers: session })).json();
assert.deepEqual([vwApi.days, vwApi.visits, vwApi.crashCount], [30, 0, 0]);
const stApi = (await invoke({ url: "/api/stage?days=3", headers: session })).json();
assert.deepEqual([stApi.days, stApi.runs, stApi.failureCount], [3, 0, 0]);
const ev = (await invoke({ url: "/api/events?hours=24&severity=WARNING", headers: session })).json();
assert.deepEqual(ev.events, []);

// legacy share endpoints are gone
assert.equal((await invoke({ url: "/api/shares", headers: session })).status, 404);
assert.equal((await invoke({ method: "POST", url: "/api/shares/aaaaaaaaa1/takedown", headers: { ...session, ...json, origin: "https://admin.run.app" }, body: {} })).status, 404);

// the beta lane's routes: 503 without a bucket; with one, the tester list and reports (../shared/betaStore.mjs,
// tested with services/beta/)
assert.equal((await invoke({ url: "/api/beta/testers", headers: session })).status, 503);
assert.equal((await invoke({ url: "/api/beta/testers" })).status, 401);
{
  const edits = [];
  const SITE = "https://beta.run.app";
  let testers = [{ id: "0000000a", name: "A", token: "t".repeat(32), added: "2026-12-17T12:00:00.000Z" }];
  const reports = [{ id: "20261217T120000Z-0123abcd", tester: "A", text: "hi", blocker: false }];
  const betaHandler = createAdminHandler({
    project: "p", clientId: CLIENT_ID, allowlist, sessionSecret: SECRET, logEntries: async () => [], series: async () => [], getKey, clock,
    betaSiteUrl: SITE,
    beta: {
      testers: async () => testers,
      editTesters: async (e) => {
        edits.push(e);
        if (testers.some((t) => t.name === e.add)) throw Object.assign(new Error(`${e.add} is already on the list.`), { status: 409 });
        return (testers = [...testers, ...(e.add ? [{ id: "0000000b", name: e.add, token: "u".repeat(32), added: "" }] : [])]);
      },
      reports: async () => ({ reports, total: reports.length }),
      updateReport: async (id, patch) => (id === reports[0].id ? { ...reports[0], blocker: patch.blocker } : null),
      screenshot: async (id) => (id === reports[0].id ? new Response(Buffer.from([0xff, 0xd8, 0xff])) : null),
    },
  });
  const call = (opts) => invokeWith(betaHandler, opts);
  const write = { ...session, ...json, origin: "https://admin.run.app" };
  assert.deepEqual((await call({ url: "/api/beta/testers", headers: session })).json(), { testers, siteUrl: SITE });
  assert.equal((await call({ method: "POST", url: "/api/beta/testers", headers: write, body: { add: "   " } })).status, 400);
  assert.equal((await call({ method: "POST", url: "/api/beta/testers", headers: write, body: { add: "x".repeat(41) } })).status, 400);
  assert.equal((await call({ method: "POST", url: "/api/beta/testers", headers: { ...write, origin: "https://evil.example.com" }, body: { add: "B" } })).status, 403);
  const added = (await call({ method: "POST", url: "/api/beta/testers", headers: write, body: { add: "B" } })).json();
  assert.deepEqual([added.testers.map((t) => t.name), added.siteUrl], [["A", "B"], SITE]);
  const dup = await call({ method: "POST", url: "/api/beta/testers", headers: write, body: { add: "A" } });
  assert.deepEqual([dup.status, dup.json().error], [409, "A is already on the list."]);
  assert.deepEqual(edits.slice(0, 1), [{ add: "B", remove: undefined }]);
  assert.equal((await call({ url: "/api/beta/feedback", headers: session })).json().reports[0].text, "hi");
  const img = await call({ url: "/api/beta/feedback/20261217T120000Z-0123abcd.jpg", headers: session });
  assert.equal(img.headers["content-type"], "image/jpeg");
  assert.equal((await call({ url: "/api/beta/feedback/nope.jpg", headers: session })).status, 404);
  assert.equal((await call({ method: "POST", url: "/api/beta/feedback/20261217T120000Z-0123abcd", headers: write, body: { blocker: true } })).json().blocker, true);
  assert.equal((await call({ method: "POST", url: "/api/beta/feedback/nope", headers: write, body: { blocker: true } })).status, 404);
}

// viewers' karaoke fixes: 503 without a bucket; with one, the reports and the review (../shared/fixStore.mjs, tested with
// the signer)
assert.equal((await invoke({ url: "/api/fixes", headers: session })).status, 503);
{
  const reviews = [];
  const report = { id: "20261219T120000Z-0123abcd", status: "new", kind: "time", to: 1.2, line: { t0: 1.4 } };
  const fixHandler = createAdminHandler({
    project: "p", clientId: CLIENT_ID, allowlist, sessionSecret: SECRET, logEntries: async () => [], series: async () => [], getKey, clock,
    previewUrl: "https://beta.run.app",
    fixes: {
      reports: async () => ({ reports: [report], total: 1 }),
      review: async (id, r) => (reviews.push([id, r]), id === report.id ? { ...report, status: "accepted" } : null),
    },
  });
  const call = (opts) => invokeWith(fixHandler, opts);
  const write = { ...session, ...json, origin: "https://admin.run.app" };
  assert.deepEqual((await call({ url: "/api/fixes", headers: session })).json(), { reports: [report], total: 1, previewUrl: "https://beta.run.app" });
  assert.equal((await call({ url: "/api/fixes" })).status, 401);
  const accepted = await call({ method: "POST", url: `/api/fixes/${report.id}`, headers: write, body: { action: "accept", to: 1.25 } });
  assert.equal(accepted.json().status, "accepted");
  assert.deepEqual(reviews[0], [report.id, { action: "accept", to: 1.25, by: "me@example.com", group: null }]);
  assert.equal((await call({ method: "POST", url: `/api/fixes/${report.id}`, headers: { ...write, origin: "https://evil.example.com" }, body: { action: "accept" } })).status, 403);
  assert.equal((await call({ method: "POST", url: "/api/fixes/nope", headers: write, body: { action: "reject" } })).status, 404);
}

// the Live Grand Prix: 503 without its bucket; with one, the seasons' boards and hiding a player (../shared/gpStore.mjs)
assert.equal((await invoke({ url: "/api/gp", headers: session })).status, 503);
{
  const dir = mkdtempSync(join(tmpdir(), "admin-gp-"));
  const storage = createDirStorage(dir);
  const pt = (v) => ({ pt: String(v), love: "1", stage: 1, song: 1, at: 1, run: "r" });
  await storage.put("days/803107-p2026-12-27/2026-12-27.json", JSON.stringify({ d1: { name: "Kaho", series: { 8031071: pt(500) } }, d3: { name: "A", series: { 8031071: pt(7) } } }));
  await storage.put("days/803107-p2026-12-27/2026-12-28.json", JSON.stringify({ d2: { name: "Sayaka", series: { 8031072: pt(9) } } }));
  // a run's file isn't a board
  await storage.put("seasons/803107-p2026-12-27/runs/d1/r.json", "{}");
  const gpHandler = createAdminHandler({
    project: "p", clientId: CLIENT_ID, allowlist, sessionSecret: SECRET, logEntries: async () => [], series: async () => [], getKey, clock,
    gp: createGpStore(storage), gpUrl: "https://gp.example",
    fetchImpl: async (url) => (assert.equal(url, "https://gp.example/schedule"), new Response(JSON.stringify({ now: 5, tests: [] }))),
  });
  const call = (opts) => invokeWith(gpHandler, opts);
  const write = { ...session, ...json, origin: "https://admin.run.app" };
  const o = (await call({ url: "/api/gp", headers: session })).json();
  assert.deepEqual(o.seasons.map((x) => [x.key, x.days.map((d) => d.day)]), [["803107-p2026-12-27", ["2026-12-28", "2026-12-27"]]]);
  // the highest Pt. first
  assert.deepEqual(o.seasons[0].days[1].players.map((p) => [p.user, p.series]), [["d1", { 8031071: "500" }], ["d3", { 8031071: "7" }]]);
  assert.deepEqual(o.hidden, []);
  assert.deepEqual((await call({ method: "POST", url: "/api/gp/hidden", headers: write, body: { user: "d1", hidden: true } })).json(), { hidden: ["d1"] });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "moderation.json"), "utf8")), { hidden: ["d1"] });
  assert.equal((await call({ method: "POST", url: "/api/gp/hidden", headers: write, body: { user: "../x", hidden: true } })).status, 400);
  assert.equal((await call({ method: "POST", url: "/api/gp/hidden", headers: { ...write, origin: "https://evil.example.com" }, body: { user: "d1", hidden: false } })).status, 403);
  assert.deepEqual((await call({ method: "POST", url: "/api/gp/hidden", headers: write, body: { user: "d1", hidden: false } })).json(), { hidden: [] });
  // test events: the schedule as the service sees it, beside events.json; add, move a clock, take off, delete
  assert.deepEqual((await call({ url: "/api/gp/schedule", headers: session })).json(), { schedule: { now: 5, tests: [] }, events: [] });
  const ev = (body) => call({ method: "POST", url: "/api/gp/events", headers: write, body });
  assert.equal((await ev({ action: "add", gp: 803107, first: "2026-12-27" })).status, 200);
  assert.equal((await ev({ action: "add", gp: 803107, first: "2026-12-27" })).status, 409);
  assert.equal((await ev({ action: "add", gp: 12, first: "2026-12-27" })).status, 400);
  assert.equal((await ev({ action: "add", gp: 805112, first: "27 Dec" })).status, 400);
  assert.equal((await ev({ action: "clock", key: "803107-p2026-12-27", offsetMs: 61 * 86_400_000 })).status, 400);
  assert.equal((await ev({ action: "clock", key: "803107-p2026-12-27", offsetMs: 86_400_000 })).status, 200);
  assert.equal((await ev({ action: "off", key: "803107-p2026-12-27", off: true })).status, 200);
  assert.equal((await ev({ action: "clock", key: "nope", offsetMs: 1 })).status, 404);
  assert.equal((await ev({ action: "explode", key: "803107-p2026-12-27" })).status, 400);
  assert.equal((await call({ method: "POST", url: "/api/gp/events", headers: { ...write, origin: "https://evil.example.com" }, body: { action: "delete", key: "803107-p2026-12-27" } })).status, 403);
  const saved = JSON.parse(readFileSync(join(dir, "events.json"), "utf8")).events;
  assert.deepEqual(saved.map(({ gp, first, offsetMs, off }) => ({ gp, first, offsetMs, off })), [{ gp: 803107, first: "2026-12-27", offsetMs: 86_400_000, off: true }]);
  assert.deepEqual((await ev({ action: "delete", key: "803107-p2026-12-27" })).json(), { events: [] });
  for (let i = 0; i < 10; i++) await ev({ action: "add", gp: 803101 + i, first: "2026-12-27" });
  assert.equal((await ev({ action: "add", gp: 805112, first: "2026-12-27" })).status, 409);
  rmSync(dir, { recursive: true, force: true });
  // a lost race with another edit (412) is read again and the edit made on what's there now
  let stored = { data: { hidden: ["x"] }, generation: "1" };
  let races = 1;
  const racing = createGpStore({
    getJson: async () => stored,
    put: async (_name, body, _type, { ifGenerationMatch }) => {
      if (races-- > 0) {
        stored = { data: { hidden: ["x", "y"] }, generation: "2" };
        throw Object.assign(new Error("precondition"), { status: 412 });
      }
      assert.equal(ifGenerationMatch, "2");
      stored = { data: JSON.parse(body), generation: "3" };
    },
    list: async () => [],
  });
  assert.deepEqual(await racing.setHidden("z", true), ["x", "y", "z"]);
}

// sign-out clears the cookie
const out = await invoke({ method: "POST", url: "/auth/logout", headers: { ...session, ...json }, body: {} });
assert.match(out.headers["set-cookie"], /Max-Age=0/);

// gacha reports (#156): a page load's last report counts, per site; percentiles from merged histograms
assert.equal(histPercentile([0, 0, 0, 0, 0, 0, 0, 0], 50), null);
assert.equal(histPercentile([0, 2, 0, 0, 0, 0, 0, 0], 50), 175); // half-way through 100–250
{
  const rep = (site, s, n, extra) => ({ jsonPayload: { event: "gacha-report", site, s, n, ...extra } });
  const g = summarizeGacha([
    rep("coolguy5530.github.io", "aaaaaaaa", 1, { pulls: 1, loads: { bgm: { n: 1, ok: 1, bytes: 100, h: [0, 1, 0, 0, 0, 0, 0, 0] } } }),
    rep("coolguy5530.github.io", "aaaaaaaa", 2, { pulls: 2, device: "phone", loads: { bgm: { n: 2, ok: 1, err: 1, bytes: 200, h: [0, 1, 1, 0, 0, 0, 0, 0] } }, waits: { pull: { n: 2, shown: 1, h: [1, 0, 0, 0, 1, 0, 0, 0] } } }),
    rep("hasu-beta-396219585185.us-central1.run.app", "bbbbbbbb", 1, { pulls: 5 }),
    { jsonPayload: { event: "load-report", page: "story" } },
  ]);
  const site = g["coolguy5530.github.io"];
  assert.equal(site.visits, 1);
  assert.equal(site.pulls, 2);
  assert.deepEqual(site.loads[0], { kind: "bgm", n: 2, ok: 1, err: 1, ab: 0, bytes: 200, p50: 250, p95: 475 });
  assert.deepEqual(site.waits.map((w) => `${w.wait}/${w.device}/${w.n}/${w.shown}`), ["pull/all/2/1", "pull/phone/2/1"]);
  assert.equal(g["hasu-beta-396219585185.us-central1.run.app"].pulls, 5);
}

console.log("All hasu-admin tests passed.");

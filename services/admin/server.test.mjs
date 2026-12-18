import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { Readable } from "node:stream";
import {
  SESSION_COOKIE,
  createGoogleKeys,
  parseAllowlist,
  parseCookies,
  readSession,
  signSession,
  verifyGoogleIdToken,
} from "./auth.mjs";
import { countLiveOpens, createAdminHandler, dayRange, percentile, summarizeLoads } from "./server.mjs";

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
assert.deepEqual(story.days.map((d) => d.n), [1, 2]);
assert.deepEqual(story.ids, [{ id: "103-ep1-part1", n: 3, p50: 4000, p95: 9000 }]);
assert.deepEqual(story.kinds.costume, { n: 2, ms: 900, end: 1800, bytes: 30e6 });
assert.equal(story.astc, 1);
assert.equal(story.stalled, 1);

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

function invoke({ method = "GET", url = "/", headers = {}, body } = {}) {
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
for (const url of ["/api/me", "/api/overview", "/api/loads", "/api/events"]) assert.equal((await invoke({ url })).status, 401, url);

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
const ld = (await invoke({ url: "/api/loads?days=3", headers: session })).json();
assert.equal(ld.days, 3);
assert.deepEqual(ld.pages, {});
const ev = (await invoke({ url: "/api/events?hours=24&severity=WARNING", headers: session })).json();
assert.deepEqual(ev.events, []);

// legacy share endpoints are gone
assert.equal((await invoke({ url: "/api/shares", headers: session })).status, 404);
assert.equal((await invoke({ method: "POST", url: "/api/shares/aaaaaaaaa1/takedown", headers: { ...session, ...json, origin: "https://admin.run.app" }, body: {} })).status, 404);

// sign-out clears the cookie
const out = await invoke({ method: "POST", url: "/auth/logout", headers: { ...session, ...json }, body: {} });
assert.match(out.headers["set-cookie"], /Max-Age=0/);

console.log("All hasu-admin tests passed.");

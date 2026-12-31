import assert from "node:assert/strict";
import http from "node:http";
import { signSession } from "../shared/auth.mjs";
import { createBetaStore } from "../shared/betaStore.mjs";
import { BETA_COOKIE, edgeKey, cacheControl, cleanContext, createBetaHandler, createCaps, decodeJpeg, inviteToken, pastedPage, previewPath, siteObject } from "./server.mjs";

let now = Date.UTC(2026, 11, 17, 12);
const clock = () => now;
const SECRET = "s".repeat(40);

/** An in-memory bucket with the createStorage() interface (../shared/gcp.mjs), generations included. */
function fakeStorage() {
  const objects = new Map();
  let gen = 1;
  const storage = {
    objects,
    async get(name) {
      const o = objects.get(name);
      return o ? new Response(o.body, { headers: { "content-type": o.type, "x-goog-generation": String(o.generation) } }) : null;
    },
    async getJson(name) {
      const o = objects.get(name);
      return o ? { data: JSON.parse(o.body.toString()), generation: String(o.generation) } : null;
    },
    async put(name, body, type, { ifGenerationMatch } = {}) {
      const cur = objects.get(name);
      if (ifGenerationMatch != null && String(cur?.generation ?? 0) !== String(ifGenerationMatch)) {
        throw Object.assign(new Error("precondition"), { status: 412 });
      }
      objects.set(name, { body: Buffer.from(body), type, generation: gen++ });
      return { name };
    },
    async list(prefix) {
      return [...objects.keys()].filter((n) => n.startsWith(prefix)).sort().map((name) => ({ name }));
    },
  };
  return storage;
}

// ---- pure helpers ----
assert.equal(siteObject("/"), "site/index.html");
assert.equal(siteObject("/live.html"), "site/live.html");
assert.equal(siteObject("/data/"), "site/data/index.html");
assert.equal(siteObject("/static/index-abc.js"), "site/static/index-abc.js");
assert.equal(siteObject("/%2e%2e/testers.json"), null);
assert.equal(siteObject("/a//b"), null);
assert.equal(siteObject("/%E0%A4%A"), null);
const q = (s) => new URLSearchParams(s);
assert.equal(previewPath("/gacha.html", q("g=1050402&q=x")), "/gacha/1050402.html");
assert.equal(previewPath("/cards.html", q("c=1032501")), "/card/1032501.html");
assert.equal(previewPath("/gacha.html", q("g=../testers")), "/gacha.html");
assert.equal(previewPath("/live.html", q("g=1050402")), "/live.html");
assert.equal(cacheControl("site/index.html"), "no-cache");
assert.match(cacheControl("site/static/index-abc.js"), /immutable/);
assert.equal(cacheControl("site/data/catalog.json"), "private, max-age=300");
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
assert.deepEqual(decodeJpeg(`data:image/jpeg;base64,${jpeg.toString("base64")}`), jpeg);
assert.equal(decodeJpeg(`data:image/png;base64,${jpeg.toString("base64")}`), null);
assert.equal(decodeJpeg(`data:image/jpeg;base64,${Buffer.from("GIF89a").toString("base64")}`), null);
const ctx = cleanContext({ url: "u".repeat(3000), viewport: { w: 390, h: "x" }, errors: Array.from({ length: 30 }, (_, i) => `e${i}`), extra: 1 });
assert.equal(ctx.url.length, 2000);
assert.deepEqual(ctx.viewport, { w: 390, h: null, dpr: null });
assert.deepEqual([ctx.errors.length, ctx.errors[0]], [20, "e10"]);
assert.equal("extra" in ctx, false);

// ---- the store ----
{
  const storage = fakeStorage();
  const store = createBetaStore(storage, { clock });
  assert.deepEqual(await store.testers(), []);
  const [friend] = await store.editTesters({ add: "  Hana   Hinoshita " });
  assert.equal(friend.name, "Hana Hinoshita");
  assert.match(friend.id, /^[0-9a-f]{8}$/);
  assert.match(friend.token, /^[\w-]{32}$/);
  assert.equal(friend.added, "2026-12-17T12:00:00.000Z");
  const two = await store.editTesters({ add: "Ruri" });
  assert.deepEqual(two.map((t) => t.name), ["Hana Hinoshita", "Ruri"]);
  assert.notEqual(two[0].token, two[1].token);
  await assert.rejects(store.editTesters({ add: "ruri" }), { status: 409 });
  await assert.rejects(store.editTesters({ add: "x".repeat(41) }), { status: 400 });
  assert.deepEqual((await store.editTesters({ remove: friend.id })).map((t) => t.name), ["Ruri"]);
  // added again: a new id and token, so the old link and its sessions stop working
  const [again] = (await store.editTesters({ add: "Hana Hinoshita" })).slice(-1);
  assert.notEqual(again.id, friend.id);
  assert.notEqual(again.token, friend.token);
  const id = await store.addReport({ tester: "Ruri", text: "hi" }, jpeg);
  assert.match(id, /^20261217T120000Z-[0-9a-f]{8}$/);
  now += 1000;
  const id2 = await store.addReport({ tester: "Ruri", text: "later" }, null);
  const listed = await store.reports();
  assert.equal(listed.total, 2);
  assert.deepEqual(listed.reports.map((r) => [r.text, r.screenshot, r.blocker]), [["later", false, false], ["hi", true, false]]);
  assert.equal((await store.updateReport(id, { blocker: true, issueUrl: "https://github.com/x/y/issues/1", tester: "forged" })).blocker, true);
  assert.equal((await store.reports()).reports[1].tester, "Ruri");
  assert.equal(await store.updateReport("../testers", { blocker: true }), null);
  assert.ok(await store.screenshot(id));
  assert.equal(await store.screenshot(id2), null);
  // a write that lost a race (412) is read again and retried, keeping the other write's field
  const put = storage.put;
  let raced = false;
  storage.put = async (name, body, type, opts) => {
    if (!raced && name.endsWith(`${id}.json`)) {
      raced = true;
      const cur = JSON.parse(storage.objects.get(name).body);
      await put(name, JSON.stringify({ ...cur, blocker: false }), type); // someone else's write in between
    }
    return put(name, body, type, opts);
  };
  assert.deepEqual(await store.updateReport(id, { resolved: true }).then((r) => [r.blocker, r.resolved]), [false, true]);
  storage.put = put;
  // only the newest `max` are read, the total still counts them all
  const few = await store.reports({ max: 1 });
  assert.deepEqual([few.reports.length, few.reports[0].text, few.total], [1, "later", 2]);
}

// ---- the caps: reserved before the write, handed back if it fails ----
{
  const caps = createCaps({ perTester: 2, all: 3, clock });
  assert.deepEqual([caps.take("a"), caps.take("a"), caps.take("a")], [true, true, false]);
  caps.give("a");
  assert.equal(caps.take("a"), true);
  assert.deepEqual([caps.take("b"), caps.take("c")], [true, false]); // 3 in all
  now += 86_400_000;
  assert.equal(caps.take("a"), true); // a new UTC day
  now -= 86_400_000;
}

// ---- the handler, over HTTP ----
const storage = fakeStorage();
const store = createBetaStore(storage, { clock });
await storage.put("site/index.html", "<p>home</p>", "text/html");
await storage.put("site/characters.html", "<p>chara</p>", "text/html");
await storage.put("site/manifest.webmanifest", '{"name":"x"}', "application/manifest+json");
await storage.put("site/static/index-abc.js", "console.log(1)", "text/javascript");
const SHARE_HEAD = `<html><head>
    <title>2025 AUTUMN LIMITED COLLECTION MEMORY — Hasunosora Archive</title>
    <meta name="description" content="2025.12.10 – 2026.01.01 (JST)&#10;UR 百生吟子「乙女詞華集」" />
    <meta property="og:title" content="2025 AUTUMN $& MEMORY" />
    <meta property="og:image" content="https://signer.example/gacha/og/banner/1050402.jpg" />
    <meta name="twitter:card" content="summary_large_image" />
    <script type="module" src="/static/gacha-abc.js"></script>
  </head><body><meta property="og:title" content="not in the head" /></body></html>`;
await storage.put("site/gacha.html", '<head><meta property="og:title" content="Gacha" /></head>', "text/html");
await storage.put("site/gacha/1050402.html", SHARE_HEAD, "text/html");
let [friend, other] = await store.editTesters({ add: "Hana" }).then(() => store.editTesters({ add: "Ruri" }));
const handler = createBetaHandler({ sessionSecret: SECRET, storage, store, clock });
const server = http.createServer(handler);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const as = (t) => ({ cookie: `${BETA_COOKIE}=${signSession(t.id, SECRET, { clock })}` });
const get = (path, headers = {}) => fetch(base + path, { headers, redirect: "manual" });

// signed out: pages say to open the invite link, files and the API don't answer
let r = await get("/characters.html?chara=1041&live=fes-1");
assert.equal(r.status, 200);
assert.match(await r.text(), /Open the invite link you were sent/);
assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
// ...with the page's link preview (chat apps' crawlers have no session): a banner's own page's tags, also for its
// first version's address, and gacha.html's own for an unknown banner; nothing else of the page, and no script
for (const path of ["/gacha/1050402.html", "/gacha.html?g=1050402&sort=asc"]) {
  r = await get(path, { "user-agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" });
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /<title>2025 AUTUMN LIMITED COLLECTION MEMORY — Hasunosora Archive<\/title>/);
  assert.match(html, /<meta property="og:title" content="2025 AUTUMN \$& MEMORY" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/signer\.example\/gacha\/og\/banner\/1050402\.jpg" \/>/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
  assert.match(html, /Open the invite link you were sent/);
  assert.doesNotMatch(html, /<script|not in the head|Hasunosora Archive · Beta/);
}
// kept a while: the same page again doesn't read the bucket
{
  const reads = [];
  const real = storage.get;
  storage.get = (name) => (reads.push(name), real.call(storage, name));
  await (await get("/gacha/1050402.html")).text();
  await (await get("/gacha.html?g=1050402")).text();
  storage.get = real;
  assert.deepEqual(reads.filter((n) => n.endsWith(".html")), []);
}
assert.match(await (await get("/gacha.html?g=999")).text(), /<title>Hasunosora Archive · Beta<\/title>\n<meta property="og:title" content="Gacha" \/>/);
assert.match(await (await get("/characters.html")).text(), /<title>Hasunosora Archive · Beta<\/title>\n<link/); // no tags
assert.match(await (await get("/robots.txt")).text(), /Allow: \/gacha\/\n[\s\S]*Disallow: \/\n$/);
assert.equal((await get("/static/index-abc.js")).status, 401);
assert.equal((await get("/api/me")).status, 401);
assert.equal((await get("/robots.txt")).status, 200);
assert.equal((await get("/_beta/invite.css")).status, 200);
// the manifests and icons at the root: browsers fetch a manifest without cookies
assert.equal(await (await get("/manifest.webmanifest")).text(), '{"name":"x"}');
assert.equal((await get("/favicon.ico")).status, 404); // public, just not in this fake bucket
assert.equal((await get("/data/catalog.webmanifest")).status, 401); // the root only

// the edge Worker's tester ids (services/beta/edge/): only with the edge key, ids and nothing else
assert.equal((await get("/api/edge/testers")).status, 403);
assert.equal((await get("/api/edge/testers", { authorization: "Bearer nope" })).status, 403);
assert.equal((await get("/api/edge/testers", { authorization: `Bearer ${edgeKey("x".repeat(40))}` })).status, 403);
r = await get("/api/edge/testers", { authorization: `Bearer ${edgeKey(SECRET)}` });
assert.equal(r.status, 200);
assert.equal(r.headers.get("cache-control"), "no-store");
assert.deepEqual(await r.json(), { ids: [friend.id, other.id] });
// a POST the edge sends on: its own host as X-Forwarded-Host, so the page's Origin is this site's (http here, as the
// test's Host is 127.0.0.1: shared/http.mjs selfOrigin)
assert.equal((await fetch(`${base}/api/tab-end`, {
  method: "POST",
  headers: { ...as(friend), "content-type": "application/json", origin: "http://beta.example", "x-forwarded-host": "beta.example" },
  body: JSON.stringify({ how: "killed", page: "/live.html" }),
})).status, 200);

// an invite link: a 90-day cookie, then the same address without the token
r = await get(`/characters.html?chara=1041&invite=${friend.token}#x`);
assert.equal(r.status, 302);
assert.equal(r.headers.get("location"), "/characters.html?chara=1041");
assert.match(r.headers.get("set-cookie"), /^hasu_beta=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/); // Secure off on 127.0.0.1
const fromInvite = { cookie: r.headers.get("set-cookie").split(";")[0] };
assert.equal(await (await get("/characters.html?chara=1041", fromInvite)).text(), "<p>chara</p>");
assert.deepEqual(await (await get("/api/me", fromInvite)).json(), { name: "Hana" });
assert.equal((await get(`/?invite=${other.token}`)).headers.get("location"), "/");
// an invite link pasted into the signed-out page's box (an installed app: its own cookies): its token, and the page it
// was pasted on
assert.equal(inviteToken(`https://hasu-beta.example/?invite=${friend.token}`), friend.token);
assert.equal(inviteToken(`  https://x.example/live.html?live=fes-1&invite=${friend.token}&t=3  `), friend.token);
assert.equal(inviteToken(friend.token), friend.token);
assert.equal(inviteToken(`https://x.example/?invite=${friend.token}.`), friend.token); // a chat's full stop
assert.equal(inviteToken(`<https://x.example/?invite=${friend.token}>`), friend.token);
// it lands on the pasted link's page, never on another host
assert.equal(pastedPage(`https://x.example/live.html?live=fes-1&invite=${friend.token}&t=3`), "/live.html?live=fes-1&t=3");
assert.equal(pastedPage(`//evil.example.com/x?invite=${friend.token}`), "/x");
assert.equal(pastedPage(friend.token), null);
r = await get(`/live.html?invite=${encodeURIComponent(`https://hasu-beta.example/characters.html?chara=1041&invite=${friend.token}`)}`);
assert.equal(r.status, 302);
assert.equal(r.headers.get("location"), "/characters.html?chara=1041");
assert.match(r.headers.get("set-cookie"), /^hasu_beta=/);
assert.match(await (await get("/")).text(), /Or paste your invite link/);
// never a redirect off the site, whatever the raw path
const rawGet = (path, headers) =>
  new Promise((ok, fail) => http.get({ host: "127.0.0.1", port: server.address().port, path, headers }, (res) => ok(res.resume())).on("error", fail));
assert.equal((await rawGet(`/.//evil.example.com/?invite=${friend.token}`)).headers.location, "/evil.example.com/");
assert.equal((await rawGet(`/\\evil.example.com/?invite=${friend.token}`)).headers.location, "/");
assert.equal((await rawGet(`//evil.example.com/?invite=${friend.token}`)).headers.location, "/");
// an unknown token: the signed-out page says so, and no cookie
r = await get("/characters.html?invite=nope");
assert.equal(r.status, 200);
assert.equal(r.headers.get("set-cookie"), null);
assert.match(await r.text(), /doesn't work anymore/);
// ...but a browser already in just loses the token
r = await get("/characters.html?chara=1041&invite=nope", fromInvite);
assert.deepEqual([r.status, r.headers.get("location"), r.headers.get("set-cookie")], [302, "/characters.html?chara=1041", null]);
// a tester list that couldn't be read yet: try again, not "doesn't work anymore"
{
  const down = createBetaHandler({ sessionSecret: SECRET, storage, store: { testers: async () => Promise.reject(new Error("bucket down")) }, clock });
  const s = http.createServer(down);
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  const res = await fetch(`http://127.0.0.1:${s.address().port}/?invite=${friend.token}`, { redirect: "manual" });
  assert.equal(res.status, 503);
  assert.match(await res.text(), /Try again/);
  s.close();
}

// a tester's session: the site, with its cache headers
r = await get("/characters.html?chara=1041", as(friend));
assert.equal(await r.text(), "<p>chara</p>");
assert.equal(r.headers.get("cache-control"), "no-cache");
assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
r = await get("/static/index-abc.js", as(friend));
assert.equal(await r.text(), "console.log(1)");
assert.match(r.headers.get("cache-control"), /immutable/);
assert.equal(await (await get("/", as(other))).text(), "<p>home</p>");
assert.equal((await get("/nope.js", as(friend))).status, 404);
// dot segments resolve inside site/ (URL parsing does it before siteObject's own check): the tester list in the
// bucket's root is never served. Sent raw, since fetch() would resolve them itself.
const rawStatus = async (path, headers) => (await rawGet(path, headers)).statusCode;
assert.equal(await rawStatus("/%2e%2e/testers.json", as(friend)), 404);
assert.equal(await rawStatus("/../testers.json", as(friend)), 404);
assert.equal(await rawStatus("/a//b.js", as(friend)), 400);
// a validly signed cookie for an id not on the list (e.g. taken off it)
assert.match(await (await get("/", as({ id: "00000000" }))).text(), /Open the invite link/);

// taking a tester off ends their access once the cached list expires (a minute); adding them again is a new id
await store.editTesters({ remove: friend.id });
assert.equal((await get("/static/index-abc.js", as(friend))).status, 200);
now += 61_000;
assert.equal((await get("/static/index-abc.js", as(friend))).status, 401);
assert.equal((await get("/static/index-abc.js", fromInvite)).status, 401);
assert.match(await (await get(`/?invite=${friend.token}`)).text(), /doesn't work anymore/);
friend = (await store.editTesters({ add: "Hana" })).find((t) => t.name === "Hana");
now += 61_000;
assert.equal((await get("/static/index-abc.js", fromInvite)).status, 401);
assert.equal((await get("/static/index-abc.js", as(friend))).status, 200);

// the old sign-in routes are gone
const post = (path, body, headers = {}) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
assert.equal((await post("/auth/google", { credential: "x" })).status, 405);

// a page that ended without closing, reported by the next one (src/beta/early.ts)
assert.equal((await post("/api/tab-end", { how: "killed", page: "/characters.html" })).status, 401);
assert.equal((await post("/api/tab-end", { how: "killed" }, { ...as(friend), origin: "https://evil.example.com" })).status, 403);
assert.equal((await post("/api/tab-end", { how: "exploded" }, as(friend))).status, 400);
assert.equal((await post("/api/tab-end", null, as(friend))).status, 400);
assert.equal((await post("/api/tab-end", { how: "killed", page: "/characters.html?who=d", ranS: 1380, heapMB: 3900.4 }, as(friend))).status, 200);
for (let i = 1; i < 50; i++) await post("/api/tab-end", { how: "killed-hidden" }, as(friend));
assert.equal((await post("/api/tab-end", { how: "discarded" }, as(friend))).status, 429);

// feedback
const tester = as(friend);
const shot = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
assert.equal((await post("/api/feedback", { text: "hi" })).status, 401);
assert.equal((await post("/api/feedback", { text: "hi" }, { ...tester, origin: "https://evil.example.com" })).status, 403);
assert.equal((await post("/api/feedback", { text: "  " }, tester)).status, 400);
assert.equal((await post("/api/feedback", { text: "x", screenshot: "data:image/png;base64,AAAA" }, tester)).status, 400);
assert.equal((await post("/api/feedback", null, tester)).status, 400); // a JSON null, not an object
assert.equal((await post("/api/feedback", { text: "no context", context: null }, tester)).status, 200);
// a failed write hands its place under the cap back
const addReport = store.addReport;
store.addReport = async () => {
  throw new Error("bucket down");
};
assert.equal((await post("/api/feedback", { text: "lost" }, tester)).status, 502);
store.addReport = addReport;
r = await post("/api/feedback", { text: " The fan cam jumps ", screenshot: shot, context: { url: "https://beta/characters.html?chara=1041", errors: ["TypeError: x"] } }, tester);
assert.equal(r.status, 200);
const { id } = await r.json();
const report = (await store.reports()).reports.find((x) => x.id === id);
assert.deepEqual(
  [report.id, report.tester, report.testerId, report.text, report.screenshot, report.context.url, report.context.errors],
  [id, "Hana", friend.id, "The fan cam jumps", true, "https://beta/characters.html?chara=1041", ["TypeError: x"]]
);
assert.ok(storage.objects.has(`reports/${id}.jpg`));
// 30 a day per tester (2 sent above; the failed one doesn't count)
for (let i = 2; i < 30; i++)assert.equal((await post("/api/feedback", { text: `n${i}` }, tester)).status, 200);
assert.equal((await post("/api/feedback", { text: "one more" }, tester)).status, 429);
assert.equal((await post("/api/feedback", { text: "another tester's" }, as(other))).status, 200);
now += 86_400_000;
assert.equal((await post("/api/feedback", { text: "next day" }, tester)).status, 200);
// too big a body
const huge = await fetch(base + "/api/feedback", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...tester },
  body: JSON.stringify({ text: "x", screenshot: "A".repeat(4_100_000) }),
}).catch(() => ({ status: 413 })); // the server may close the connection mid-upload
assert.equal(huge.status, 413);

server.close();

// filed as a GitHub issue: the report carries its link from the start; a filer that fails never loses the report
{
  const seen = [], withdrawn = [];
  const issues = {
    file: async (rep) => (seen.push(rep), rep.text === "boom" ? Promise.reject(new Error("GitHub down")) : { url: "https://github.com/o/r/issues/470", attached: Promise.resolve() }),
    withdraw: async (url) => withdrawn.push(url),
  };
  const filing = createBetaHandler({ sessionSecret: SECRET, storage, store, clock, issues });
  const s = http.createServer(filing);
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  const send = (body) =>
    fetch(`http://127.0.0.1:${s.address().port}/api/feedback`, { method: "POST", headers: { "Content-Type": "application/json", ...as(other) }, body: JSON.stringify(body) });
  let res = await send({ text: "The ring is hard to grab", context: { url: "https://beta/characters.html" } });
  assert.equal(res.status, 200);
  let rid = (await res.json()).id;
  assert.equal(seen[0].id, rid); // the issue names the report's id
  assert.equal(seen[0].tester, undefined); // and never the tester
  let stored = (await store.reports()).reports.find((x) => x.id === rid);
  assert.deepEqual([stored.issueUrl, stored.tester], ["https://github.com/o/r/issues/470", "Ruri"]);
  res = await send({ text: "boom" });
  assert.equal(res.status, 200);
  rid = (await res.json()).id;
  stored = (await store.reports()).reports.find((x) => x.id === rid);
  assert.deepEqual([stored.text, stored.issueUrl], ["boom", ""]);
  // filed, but the report couldn't be stored: its issue is withdrawn
  const addReport = store.addReport;
  store.addReport = async () => {
    throw new Error("bucket down");
  };
  res = await send({ text: "lost after filing" });
  assert.equal(res.status, 502);
  assert.deepEqual(withdrawn, ["https://github.com/o/r/issues/470"]);
  store.addReport = addReport;
  s.close();
}
console.log("beta server tests passed");

// signed-out preview lookups only for the site's pages and share pages (no bucket read for a made-up path)
{
  const { previewable } = await import("./server.mjs");
  for (const ok of ["site/gacha.html", "site/index.html", "site/card/1011501.html", "site/gacha/1050401.html"]) assert.equal(previewable(ok), true, ok);
  for (const no of ["site/x123.html", "site/static/a.js", "site/card/../x.html", "site/card/12.html", "elsewhere/gacha.html"]) assert.equal(previewable(no), false, no);
  console.log("preview paths ok");
}

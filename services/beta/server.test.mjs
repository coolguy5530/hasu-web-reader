import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import http from "node:http";
import { signSession } from "../shared/auth.mjs";
import { createBetaStore } from "../shared/betaStore.mjs";
import { BETA_COOKIE, cacheControl, cleanContext, createBetaHandler, createCaps, decodeJpeg, siteObject } from "./server.mjs";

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
  assert.deepEqual(await store.editTesters({ add: " Friend@Example.com " }), ["friend@example.com"]);
  assert.deepEqual(await store.editTesters({ add: "b@example.com" }), ["b@example.com", "friend@example.com"]);
  assert.deepEqual(await store.editTesters({ remove: "FRIEND@example.com" }), ["b@example.com"]);
  const id = await store.addReport({ email: "b@example.com", text: "hi" }, jpeg);
  assert.match(id, /^20261217T120000Z-[0-9a-f]{8}$/);
  now += 1000;
  const id2 = await store.addReport({ email: "b@example.com", text: "later" }, null);
  const listed = await store.reports();
  assert.equal(listed.total, 2);
  assert.deepEqual(listed.reports.map((r) => [r.text, r.screenshot, r.blocker]), [["later", false, false], ["hi", true, false]]);
  assert.equal((await store.updateReport(id, { blocker: true, issueUrl: "https://github.com/x/y/issues/1", email: "forged" })).blocker, true);
  assert.equal((await store.reports()).reports[1].email, "b@example.com");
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
await store.editTesters({ add: "friend@example.com" });
// a stand-in for Google's signing key (../admin/server.test.mjs tests the token checks themselves)
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function idToken(email) {
  const claims = { iss: "https://accounts.google.com", aud: "cid", email, email_verified: true, iat: now / 1000 - 10, exp: now / 1000 + 3600 };
  const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), privateKey).toString("base64url")}`;
}
const handler = createBetaHandler({
  clientId: "cid",
  owners: ["owner@example.com"],
  sessionSecret: SECRET,
  getKey: async (kid) => (kid === "k1" ? publicKey : null),
  storage,
  store,
  clock,
});
const server = http.createServer(handler);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const as = (email) => ({ cookie: `${BETA_COOKIE}=${signSession(email, SECRET, { clock })}` });
const get = (path, headers = {}) => fetch(base + path, { headers, redirect: "manual" });

// signed out: pages ask to sign in at the same address, files and the API don't answer
let r = await get("/characters.html?chara=1041&live=fes-1");
assert.equal(r.status, 200);
assert.match(await r.text(), /Sign in with the Google account/);
assert.match(r.headers.get("content-security-policy"), /accounts\.google\.com/);
assert.equal((await get("/static/index-abc.js")).status, 401);
assert.equal((await get("/api/me")).status, 401);
assert.equal((await get("/robots.txt")).status, 200);
assert.equal((await get("/_beta/signin.js")).status, 200);
// the manifests and icons at the root: browsers fetch a manifest without cookies
assert.equal(await (await get("/manifest.webmanifest")).text(), '{"name":"x"}');
assert.equal((await get("/favicon.ico")).status, 404); // public, just not in this fake bucket
assert.equal((await get("/data/catalog.webmanifest")).status, 401); // the root only

// a tester's session: the site, with its cache headers
r = await get("/characters.html?chara=1041", as("friend@example.com"));
assert.equal(await r.text(), "<p>chara</p>");
assert.equal(r.headers.get("cache-control"), "no-cache");
assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
r = await get("/static/index-abc.js", as("friend@example.com"));
assert.equal(await r.text(), "console.log(1)");
assert.match(r.headers.get("cache-control"), /immutable/);
assert.equal(await (await get("/", as("owner@example.com"))).text(), "<p>home</p>");
assert.equal((await get("/nope.js", as("friend@example.com"))).status, 404);
// dot segments resolve inside site/ (URL parsing does it before siteObject's own check): the tester list in the
// bucket's root is never served. Sent raw, since fetch() would resolve them itself.
const rawStatus = (path, headers) =>
  new Promise((ok, fail) => http.get({ host: "127.0.0.1", port: server.address().port, path, headers }, (res) => ok(res.resume().statusCode)).on("error", fail));
assert.equal(await rawStatus("/%2e%2e/testers.json", as("friend@example.com")), 404);
assert.equal(await rawStatus("/../testers.json", as("friend@example.com")), 404);
assert.equal(await rawStatus("/a//b.js", as("friend@example.com")), 400);
assert.deepEqual(await (await get("/api/me", as("friend@example.com"))).json(), { email: "friend@example.com" });
// someone not on the list, with a validly signed cookie (e.g. taken off the list)
assert.match(await (await get("/", as("stranger@example.com"))).text(), /Sign in/);

// taking a tester off ends their access once the cached list expires (a minute)
await store.editTesters({ remove: "friend@example.com" });
assert.equal((await get("/static/index-abc.js", as("friend@example.com"))).status, 200);
now += 61_000;
assert.equal((await get("/static/index-abc.js", as("friend@example.com"))).status, 401);
await store.editTesters({ add: "friend@example.com" });
now += 61_000;

// sign-in and logout: JSON from our own origin only
const post = (path, body, headers = {}) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
assert.equal((await fetch(base + "/auth/logout", { method: "POST", body: "x" })).status, 403);
assert.equal((await post("/auth/logout", {}, { origin: "https://evil.example.com" })).status, 403);
r = await post("/auth/google", { credential: idToken("friend@example.com") });
assert.equal(r.status, 200);
assert.match(r.headers.get("set-cookie"), /^hasu_beta=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800$/); // Secure off on 127.0.0.1
const fromSignIn = { cookie: r.headers.get("set-cookie").split(";")[0] };
assert.equal(await (await get("/characters.html", fromSignIn)).text(), "<p>chara</p>");
r = await post("/auth/google", { credential: idToken("stranger@example.com") });
assert.equal(r.status, 403);
assert.match((await r.json()).error, /tester list/);
r = await post("/auth/logout", {});
assert.match(r.headers.get("set-cookie"), /hasu_beta=; .*SameSite=Lax; Max-Age=0/);
assert.equal((await post("/auth/dev", {})).status, 404); // no dev login unless asked for

// feedback
const tester = as("friend@example.com");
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
  [report.id, report.email, report.text, report.screenshot, report.context.url, report.context.errors],
  [id, "friend@example.com", "The fan cam jumps", true, "https://beta/characters.html?chara=1041", ["TypeError: x"]]
);
assert.ok(storage.objects.has(`reports/${id}.jpg`));
// 30 a day per tester (2 sent above; the failed one doesn't count)
for (let i = 2; i < 30; i++)assert.equal((await post("/api/feedback", { text: `n${i}` }, tester)).status, 200);
assert.equal((await post("/api/feedback", { text: "one more" }, tester)).status, 429);
assert.equal((await post("/api/feedback", { text: "the owner's" }, as("owner@example.com"))).status, 200);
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
console.log("beta server tests passed");

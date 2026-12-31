import assert from "node:assert/strict";
import { signSession } from "../../shared/auth.mjs";
import { edgeKey as serverEdgeKey } from "../server.mjs";
import { BETA_COOKIE, cacheControl, cookie, createHandler, createTesterIds, edgeKey, servedHere, sessionId, TESTERS_FRESH_MS, TESTERS_STALE_MS } from "./worker.mjs";

const SECRET = "s".repeat(40);
const ORIGIN = "https://hasu-beta-example.a.run.app";

// ---- the cookie and key match Cloud Run's ----
{
  const now = Date.UTC(2026, 11, 31, 12);
  const value = signSession("tester-1", SECRET, { clock: () => now, seconds: 3600 });
  assert.equal(await sessionId(value, SECRET, now), "tester-1");
  assert.equal(await sessionId(value, SECRET, now + 3601_000), null, "expired");
  assert.equal(await sessionId(value, "x".repeat(40), now), null, "another key");
  assert.equal(await sessionId(`x${value.slice(1)}`, SECRET, now), null, "tampered");
  assert.equal(await sessionId("", SECRET, now), null);
  assert.equal(await sessionId("not.base64!", SECRET, now), null);
  assert.equal(await edgeKey(SECRET), serverEdgeKey(SECRET));
}

// ---- helpers ----
assert.equal(cookie("a=1; hasu_beta=v%2E1; b=2", BETA_COOKIE), "v.1");
assert.equal(cookie("a=1", BETA_COOKIE), null);
assert.equal(cacheControl("/live.html"), "no-cache");
assert.equal(cacheControl("/index.html"), "no-cache");
assert.equal(cacheControl("/static/app-abc123.js"), "private, max-age=31536000, immutable");
assert.equal(cacheControl("/data/catalog.json"), "private, max-age=300");
{
  const at = (u, method = "GET") => servedHere(new Request(u, { method }), new URL(u));
  assert.equal(at("https://b.test/live.html"), true);
  assert.equal(at("https://b.test/live.html?invite=abc"), false);
  assert.equal(at("https://b.test/api/me"), false);
  assert.equal(at("https://b.test/_beta/invite.css"), false);
  assert.equal(at("https://b.test/robots.txt"), false);
  assert.equal(at("https://b.test/api/feedback", "POST"), false);
  assert.equal(at("https://b.test/live.html", "POST"), false);
}

// ---- the tester ids: fresh for a minute, then refreshed behind a stale list, then fetched before answering ----
{
  let now = 0;
  let calls = 0;
  let ids = ["a"];
  let fail = false;
  const waits = [];
  const testerIds = createTesterIds({ fetchIds: async () => (calls++, fail ? Promise.reject(new Error("down")) : ids), clock: () => now });
  assert.deepEqual([...(await testerIds())], ["a"]);
  assert.equal(calls, 1);
  now += TESTERS_FRESH_MS - 1;
  await testerIds();
  assert.equal(calls, 1, "still fresh");
  ids = ["b"];
  now += 2;
  assert.deepEqual([...(await testerIds((p) => waits.push(p)))], ["a"], "stale list while it refreshes");
  await Promise.all(waits);
  assert.deepEqual([...(await testerIds())], ["b"]);
  fail = true;
  now += TESTERS_STALE_MS;
  assert.equal(await testerIds(), null, "too old and Cloud Run down: no list");
}

// ---- the handler ----
const now = Date.now();
const signedIn = `${BETA_COOKIE}=${signSession("t1", SECRET, { clock: () => now, seconds: 3600 })}`;
const sent = [];
globalThis.fetch = async (req, init) => {
  const r = req instanceof Request ? req : new Request(req, init);
  sent.push(r);
  if (r.url === `${ORIGIN}/api/edge/testers`) {
    assert.equal(r.headers.get("authorization"), `Bearer ${serverEdgeKey(SECRET)}`);
    return Response.json({ ids: ["t1"] });
  }
  return new Response("from cloud run", { status: 200, headers: { "x-from": "cloud-run" } });
};
const files = { "/live.html": "<html>live</html>", "/index.html": "<html>home</html>", "/static/a.js": "js", "/site.webmanifest": "{}" };
const env = {
  BETA_ORIGIN: ORIGIN,
  SESSION_SECRET: SECRET,
  ASSETS: {
    fetch: async (req) => {
      const body = files[new URL(req.url).pathname];
      return body ? new Response(body, { headers: { "Cache-Control": "public, max-age=0, must-revalidate", ETag: '"x"' } }) : new Response("", { status: 404 });
    },
  },
};
const ctx = { waitUntil: () => {} };
const get = (path, { cookie: c, method = "GET", e = env } = {}) =>
  createHandler()(new Request(`https://beta.example${path}`, { method, headers: c ? { Cookie: c } : {} }), e, ctx);

{
  sent.length = 0;
  const res = await get("/live.html", { cookie: signedIn });
  assert.equal(await res.text(), "<html>live</html>");
  assert.equal(res.headers.get("cache-control"), "no-cache");
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(sent.map((r) => r.url), [`${ORIGIN}/api/edge/testers`], "only the tester ids from Cloud Run");
}
assert.equal(await (await get("/", { cookie: signedIn })).text(), "<html>home</html>", "a folder is its index.html");
assert.equal((await get("/static/a.js", { cookie: signedIn })).headers.get("cache-control"), "private, max-age=31536000, immutable");
assert.equal((await get("/nope.js", { cookie: signedIn })).status, 404);
assert.equal(await (await get("/site.webmanifest")).text(), "{}", "manifests and icons to anyone");
{
  sent.length = 0;
  const res = await get("/live.html");
  assert.equal(res.headers.get("x-from"), "cloud-run", "signed out: Cloud Run's page");
  assert.equal(sent[0].url, `${ORIGIN}/live.html`);
  assert.equal(sent[0].headers.get("x-forwarded-host"), "beta.example");
}
{
  sent.length = 0;
  const res = await get("/live.html?invite=tok");
  assert.equal(res.headers.get("x-from"), "cloud-run");
  assert.equal(sent[0].url, `${ORIGIN}/live.html?invite=tok`);
  assert.equal(sent[0].redirect, "manual", "Cloud Run's redirect and cookie reach the browser");
}
{
  const other = `${BETA_COOKIE}=${signSession("gone", SECRET, { clock: () => now, seconds: 3600 })}`;
  assert.equal((await get("/live.html", { cookie: other })).headers.get("x-from"), "cloud-run", "a tester taken off");
  assert.equal((await get("/live.html", { cookie: signedIn, e: { ...env, SESSION_SECRET: "" } })).headers.get("x-from"), "cloud-run", "no secret yet");
  assert.equal((await get("/api/me", { cookie: signedIn })).headers.get("x-from"), "cloud-run");
}

console.log("worker tests passed");

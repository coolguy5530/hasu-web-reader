import assert from "node:assert/strict";
import { signSession } from "../../shared/auth.mjs";
import { edgeKey as serverEdgeKey } from "../server.mjs";
import { cacheControl as serverCacheControl } from "../server.mjs";
import { cacheControlFor } from "../siteRules.mjs";
import {
  BETA_COOKIE, cookie, createHandler, createTesterIds, edgeKey, servedHere, sessionId,
  TESTERS_FRESH_MS, TESTERS_REFRESH_MS, TESTERS_RETRY_MS, TESTERS_STALE_MS,
} from "./worker.mjs";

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
assert.equal(cookie("hasu_beta=old; hasu_beta=new", BETA_COOKIE), "new", "the last, as parseCookies");
// one cache policy at both addresses (siteRules.mjs)
for (const path of ["/live.html", "/index.html", "/static/app-abc123.js", "/data/catalog.json"]) {
  assert.equal(serverCacheControl(`site${path}`), cacheControlFor(path));
}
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

// ---- the tester ids: fresh for a minute, refreshed behind the list up to 3, then waited for; old ones only if Cloud Run
// can't answer ----
{
  let now = 0;
  let calls = 0;
  let ids = ["a"];
  let fail = false;
  const waits = [];
  const failingCache = { match: async () => null, put: async () => Promise.reject(new Error("cache full")) };
  const testerIds = createTesterIds({
    fetchIds: async () => (calls++, fail ? Promise.reject(new Error("down")) : ids),
    cache: failingCache,
    clock: () => now,
  });
  assert.deepEqual([...(await testerIds())], ["a"], "a failed cache write keeps the ids");
  assert.equal(calls, 1);
  now += TESTERS_FRESH_MS - 1;
  await testerIds();
  assert.equal(calls, 1, "still fresh");
  ids = ["b"];
  now += 2;
  assert.deepEqual([...(await testerIds((p) => waits.push(p)))], ["a"], "the list while new ones come");
  await Promise.all(waits);
  assert.deepEqual([...(await testerIds())], ["b"]);
  ids = ["c"];
  now += TESTERS_REFRESH_MS;
  assert.deepEqual([...(await testerIds())], ["c"], "over 3 minutes: waited for");
  fail = true;
  now += TESTERS_REFRESH_MS;
  const before = calls;
  assert.deepEqual([...(await testerIds())], ["c"], "Cloud Run down: the old list, up to 10 minutes");
  await testerIds();
  assert.equal(calls, before + 1, "a failed fetch isn't tried again straight away");
  now += TESTERS_RETRY_MS;
  await testerIds();
  assert.equal(calls, before + 2);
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
// Cloud Run can't give the ids: a valid cookie still gets this build, never the bucket's (whose file names differ)
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (req, init) => {
    const r = req instanceof Request ? req : new Request(req, init);
    if (r.url.endsWith("/api/edge/testers")) return new Response("down", { status: 503 });
    return realFetch(req, init);
  };
  const res = await createHandler()(new Request("https://beta.example/live.html", { headers: { Cookie: signedIn } }), env, ctx);
  assert.equal(await res.text(), "<html>live</html>");
  globalThis.fetch = realFetch;
}

// the deploy settings that must stay (wrangler.jsonc): Previews' addresses on through deploys, and no Workers Logs (they'd
// record invite tokens from the URLs)
{
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const config = JSON.parse(text);
  assert.equal(config.preview_urls, true);
  assert.equal(config.observability?.enabled, false);
  assert.equal(config.assets.run_worker_first, true, "every request is checked first");
}

console.log("worker tests passed");

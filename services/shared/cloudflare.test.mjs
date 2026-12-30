// node services/shared/cloudflare.test.mjs (CI): the Cloudflare analytics reads (#753), against a fake GraphQL API
import assert from "node:assert/strict";
import { WATCH_LIMITS, agentFamily, createCloudflareAnalytics, isBrowser, watchAlerts } from "./cloudflare.mjs";

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1";
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
assert.equal(agentFamily(iphone), "Safari on iPhone");
assert.equal(agentFamily(mac), "Chrome on Macintosh");
assert.equal(agentFamily("archive-mirror/1.0"), "archive-mirror/1.0");
assert.equal(agentFamily("python-requests/2.34.2 (x)"), "python-requests/2.34.2");
assert.equal(agentFamily(""), "(none)");
assert.equal(isBrowser(iphone), true);
assert.equal(isBrowser("curl/8.14.1"), false);

const calls = [];
const fakeFetch = async (url, init) => {
  const { query, variables } = JSON.parse(init.body);
  calls.push({ query, variables, auth: init.headers.Authorization });
  const viewer = query.includes("zones(")
    ? { zones: [{
        daily: [{ dimensions: { date: "2026-12-30" }, sum: { requests: 100, bytes: 5000, cachedRequests: 60, cachedBytes: 3000 } }],
        cache: [
          { count: 60, sum: { edgeResponseBytes: 3000 }, dimensions: { cacheStatus: "hit", edgeResponseStatus: 200 } },
          { count: 30, sum: { edgeResponseBytes: 2000 }, dimensions: { cacheStatus: "miss", edgeResponseStatus: 200 } },
          { count: 3, sum: { edgeResponseBytes: 0 }, dimensions: { cacheStatus: "miss", edgeResponseStatus: 502 } },
          { count: 7, sum: { edgeResponseBytes: 0 }, dimensions: { cacheStatus: "none", edgeResponseStatus: 403 } },
        ],
        agents: [{ count: 50, dimensions: { userAgent: iphone } }, { count: 40, dimensions: { userAgent: iphone.replace("18_7", "18_6") } }, { count: 10, dimensions: { userAgent: "curl/8.14.1" } }],
        blocks: [
          { count: 6, dimensions: { securitySource: "firewallCustom", userAgent: "curl/8.14.1" } },
          { count: 1, dimensions: { securitySource: "ratelimit", userAgent: mac } },
        ],
      }] }
    : { accounts: [{ r2OperationsAdaptiveGroups: [
        { sum: { requests: 30 }, dimensions: { actionType: "GetObject" } },
        { sum: { requests: 5 }, dimensions: { actionType: "HeadObject" } },
        { sum: { requests: 2 }, dimensions: { actionType: "PutObject" } },
        { sum: { requests: 1 }, dimensions: { actionType: "DeleteObject" } }, // free: neither class
      ] }] };
  return new Response(JSON.stringify({ data: { viewer } }), { status: 200 });
};

const now = Date.parse("2026-12-30T12:00:00Z");
const cf = createCloudflareAnalytics({ token: "t", zoneId: "z", accountId: "a", fetchImpl: fakeFetch, clock: () => now });
const t = await cf.traffic({ from: now - 60 * 86_400_000 });
// the adaptive window is clamped to 30 days; the daily totals keep the asked-for start
assert.ok(Date.parse(t.from) >= now - 30 * 86_400_000);
assert.equal(calls[0].variables.fromDate, "2026-10-31");
assert.equal(calls[0].auth, "Bearer t");
assert.deepEqual(t.daily, [{ day: "2026-12-30", requests: 100, cached: 60, bytes: 5000, cachedBytes: 3000 }]);
assert.deepEqual(t.byCache.miss, { n: 33, bytes: 2000 });
assert.equal(t.errors5xx, 3);
assert.deepEqual(t.agents, { "Safari on iPhone": 90, "curl/8.14.1": 10 }); // versions don't split a family
assert.deepEqual(t.blocks, { total: 7, browsers: 1, byRule: { "not a browser (custom rule)": 6, "rate limit (2,500 / 10 s)": 1 }, agents: { "curl/8.14.1": 6, "Chrome on Macintosh": 1 } });
assert.deepEqual(t.r2, { classA: 2, classB: 35, byAction: { GetObject: 30, HeadObject: 5, PutObject: 2, DeleteObject: 1 } });

// alerts: only what someone should act on
assert.deepEqual(watchAlerts(t), []);
const bad = { errors5xx: WATCH_LIMITS.errors5xx, blocks: { browsers: WATCH_LIMITS.browserBlocks }, r2: { classA: 0, classB: WATCH_LIMITS.r2ClassB } };
assert.deepEqual(watchAlerts(bad).map((a) => a.reason), ["errors5xx", "browserBlocks", "r2ClassB"]);
assert.deepEqual(watchAlerts({ errors5xx: 0, blocks: { browsers: 0, total: 1e6 }, r2: { classA: 0, classB: 0 } }), []); // non-browser blocks never alert

// errors come through
const failing = createCloudflareAnalytics({ token: "t", zoneId: "z", accountId: "a", fetchImpl: async () => new Response(JSON.stringify({ data: null, errors: [{ message: "no permission" }] })) });
await assert.rejects(failing.traffic({ from: now - 3600_000, to: now }), /no permission/);
assert.throws(() => createCloudflareAnalytics({ token: "", zoneId: "z", accountId: "a" }), /token/);

console.log("All cloudflare tests passed.");

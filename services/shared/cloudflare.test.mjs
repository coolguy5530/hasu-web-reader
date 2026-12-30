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
        ...(query.includes("daily:") ? { daily: [{ dimensions: { date: "2026-12-30" }, sum: { requests: 100, bytes: 5000, cachedRequests: 60, cachedBytes: 3000 } }] } : {}),
        cache: [
          { count: 60, sum: { edgeResponseBytes: 3000 }, dimensions: { cacheStatus: "hit", edgeResponseStatus: 200 } },
          { count: 30, sum: { edgeResponseBytes: 2000 }, dimensions: { cacheStatus: "miss", edgeResponseStatus: 200 } },
          { count: 3, sum: { edgeResponseBytes: 0 }, dimensions: { cacheStatus: "miss", edgeResponseStatus: 502 } },
          { count: 7, sum: { edgeResponseBytes: 0 }, dimensions: { cacheStatus: "none", edgeResponseStatus: 403 } },
        ],
        ...(query.includes("agents: http") ? { agents: [{ count: 50, dimensions: { userAgent: iphone } }, { count: 40, dimensions: { userAgent: iphone.replace("18_7", "18_6") } }, { count: 10, dimensions: { userAgent: "curl/8.14.1" } }] } : {}),
        blocks: [{ count: 6, dimensions: { securitySource: "firewallCustom" } }, { count: 1, dimensions: { securitySource: "ratelimit" } }],
        browserBlocks: [{ count: 1, dimensions: { securitySource: "ratelimit" } }],
        browserBlockIps: [{ count: 1, dimensions: { clientIP: "192.0.2.1" } }],
        ...(query.includes("blockAgents") ? { blockAgents: [{ count: 6, dimensions: { userAgent: "curl/8.14.1" } }, { count: 1, dimensions: { userAgent: mac } }] } : {}),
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
assert.deepEqual(t.blocks, { total: 7, browsers: 1, byRule: { "not a browser (custom rule)": 6, "rate limit (2,500 / 10 s)": 1 }, browserIps: 1, browserIpsFloor: false, agents: { "curl/8.14.1": 6, "Chrome on Macintosh": 1 } });
assert.equal(t.cachedShare, 3000 / 5000); // hit (and stale, revalidated, updating) bytes over all
assert.ok(!JSON.stringify(t).includes("192.0.2.1")); // addresses are counted, never returned
assert.deepEqual(t.r2, { classA: 2, classB: 35, byAction: { GetObject: 30, HeadObject: 5, PutObject: 2, DeleteObject: 1 } });

// light (the hourly watch): no daily totals or user agent rankings asked for or returned
calls.length = 0;
const lt = await cf.traffic({ from: now - 3600_000, to: now, light: true });
assert.ok(!calls[0].query.includes("daily:") && !calls[0].query.includes("blockAgents"));
assert.deepEqual([lt.daily, lt.agents, lt.blocks.agents], [[], {}, {}]);
assert.equal(lt.blocks.total, 7);

// alerts: only what someone should act on
assert.deepEqual(watchAlerts(t), []);
const bad = { errors5xx: WATCH_LIMITS.errors5xx, blocks: { browserIps: WATCH_LIMITS.browserBlockIps }, r2: { classA: 0, classB: WATCH_LIMITS.r2ClassB } };
assert.deepEqual(watchAlerts(bad).map((a) => a.reason), ["errors5xx", "browserBlocks", "r2ClassB"]);
assert.deepEqual(watchAlerts({ errors5xx: 0, blocks: { browserIps: 0, total: 1e6 }, r2: { classA: 0, classB: 0 } }), []); // non-browser blocks never alert
// one crawler faking a browser into the rate limit: thousands of blocks, one address, no alert
assert.deepEqual(watchAlerts({ errors5xx: 0, blocks: { browsers: 5000, browserIps: 1 }, r2: { classA: 0, classB: 0 } }), []);

// errors come through
const failing = createCloudflareAnalytics({ token: "t", zoneId: "z", accountId: "a", fetchImpl: async () => new Response(JSON.stringify({ data: null, errors: [{ message: "no permission" }] })) });
await assert.rejects(failing.traffic({ from: now - 3600_000, to: now }), /no permission/);
assert.throws(() => createCloudflareAnalytics({ token: "" }), /token/);

console.log("All cloudflare tests passed.");

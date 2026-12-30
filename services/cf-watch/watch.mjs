/**
 * hasu-cf-watch (#753, docs/monitoring.md "Cloudflare"): once an hour, the last full hour of the assets' traffic on
 * Cloudflare and R2, as one JSON log line (`"event": "cf-watch"`), plus a WARNING line per limit crossed
 * (`"event": "cf-watch-alert"`, ../shared/cloudflare.mjs WATCH_LIMITS). The log-based metric hasu_cf_alerts counts
 * those, and the policy "hasu R2: traffic alert" emails on any (services/monitoring/). Cloud Monitoring can't read
 * Cloudflare itself; this stands in for the Cloud CDN's metrics and its 403 alert.
 *
 * Env: CF_ANALYTICS_TOKEN (secret hasu-cf-analytics-token); the zone and account are cloudflare.mjs's. The policy also
 * alerts when no `cf-watch` line arrives for 3 hours (the job broken or never run).
 * Locally: CF_ANALYTICS_TOKEN=$(cat ~/.config/hasu/cloudflare-analytics-token) NODE_USE_ENV_PROXY=1 node services/cf-watch/watch.mjs
 */
import { createCloudflareAnalytics, watchAlerts } from "../shared/cloudflare.mjs";

const HOUR = 3_600_000;
const to = Math.floor(Date.now() / HOUR) * HOUR;
const from = to - HOUR;
try {
  // inside the try: a missing or blank token alerts like any failed read
  const cf = createCloudflareAnalytics({ token: (process.env.CF_ANALYTICS_TOKEN || "").trim() });
  const t = await cf.traffic({ from, to, light: true });
  console.log(JSON.stringify({
    severity: "INFO", event: "cf-watch", from: t.from, to: t.to,
    requests: Object.values(t.byCache).reduce((n, c) => n + c.n, 0), hit: t.byCache.hit?.n ?? 0, miss: t.byCache.miss?.n ?? 0,
    bytes: Object.values(t.byCache).reduce((n, c) => n + c.bytes, 0), cachedShare: t.cachedShare, errors5xx: t.errors5xx,
    blocks: t.blocks.total, blocksByRule: t.blocks.byRule, browserBlocks: t.blocks.browsers, browserBlockIps: t.blocks.browserIps,
    r2ClassA: t.r2.classA, r2ClassB: t.r2.classB,
  }));
  for (const a of watchAlerts(t)) {
    console.log(JSON.stringify({
      severity: "WARNING", event: "cf-watch-alert", ...a, from: t.from, to: t.to,
      message: `${a.reason} ${a.value} in the hour from ${t.from} (limit ${a.limit})`,
    }));
  }
} catch (e) {
  // a failed read alerts too: a watch that can't see is as bad as one that saw something
  console.log(JSON.stringify({ severity: "WARNING", event: "cf-watch-alert", reason: "readFailed", value: 1, limit: 1, message: e.message }));
  process.exitCode = 1;
}

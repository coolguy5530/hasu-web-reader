/**
 * Cloudflare's GraphQL Analytics API for the assets on R2 (#753, docs/monitoring.md "Cloudflare"): what the Cloud CDN's
 * metrics and logs gave before the switch. Read by the admin site's Overview and the hourly hasu-cf-watch job.
 *
 * Datasets on the Free plan (their limits read from the API's `settings`, 2026-12-30): httpRequestsAdaptiveGroups
 * (per request, grouped: cache status, status, user agent, the WAF's securityAction/securitySource; 31 days kept, 30 per
 * query), httpRequests1dGroups (daily totals, a year), r2OperationsAdaptiveGroups (R2's billed operations, 90 days). The
 * token needs Zone Analytics Read and Account Analytics Read, nothing else (secret hasu-cf-analytics-token).
 */

const API = "https://api.cloudflare.com/client/v4/graphql";
const DAY = 86_400_000;
// R2's operation classes (developers.cloudflare.com/r2/pricing): what each costs
export const R2_CLASS_A = new Set(["ListBuckets", "PutBucket", "ListObjects", "PutObject", "CopyObject", "CompleteMultipartUpload",
  "CreateMultipartUpload", "LifecycleStorageTierTransition", "ListMultipartUploads", "UploadPart", "UploadPartCopy", "ListParts",
  "PutBucketEncryption", "PutBucketCors", "PutBucketLifecycleConfiguration"]);
export const R2_CLASS_B = new Set(["HeadBucket", "HeadObject", "GetObject", "UsageSummary", "GetBucketEncryption", "GetBucketLocation",
  "GetBucketCors", "GetBucketLifecycleConfiguration"]);
/** the WAF's sources as the dataset names them, as the admin shows them */
export const BLOCK_RULE = { firewallCustom: "not a browser (custom rule)", firewallManaged: "Cloudflare managed rules", ratelimit: "rate limit (2,500 / 10 s)", rateLimit: "rate limit (2,500 / 10 s)" };

/** A browser's user agent, as the custom rule tells them apart (docs/asset-server.md, "Cloudflare R2"). */
export const isBrowser = (ua) => String(ua || "").startsWith("Mozilla/");

/** A user agent cut to its product and platform, so versions don't split the top list ("Mozilla/5.0 (iPhone; …) … Safari"). */
export function agentFamily(ua) {
  const s = String(ua || "");
  if (!s) return "(none)";
  if (!isBrowser(s)) return s.split(/[\s(]/)[0].slice(0, 60);
  const platform = /\((iPhone|iPad|Android|Macintosh|Windows|X11|Linux|CrOS)/.exec(s)?.[1] ?? "other";
  const browser = /HeadlessChrome/.test(s) ? "HeadlessChrome" : /Edg\//.test(s) ? "Edge" : /Firefox\//.test(s) ? "Firefox"
    : /CriOS|Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : /bot|crawl|spider/i.test(s) ? "bot" : "other";
  return browser === "other" && platform === "other" ? "other browser" : `${browser} on ${platform}`;
}

export function createCloudflareAnalytics({ token, zoneId, accountId, bucket = "hasu-archive-assets", fetchImpl = globalThis.fetch, clock = () => Date.now() }) {
  if (!token || !zoneId || !accountId) throw new Error("Cloudflare analytics needs a token, a zone id and an account id");

  async function gql(query, variables) {
    const res = await fetchImpl(API, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Cloudflare GraphQL: HTTP ${res.status}`);
    const body = await res.json();
    if (body.errors?.length) throw new Error(`Cloudflare GraphQL: ${body.errors[0].message}`);
    return body.data.viewer;
  }

  const zoneQuery = `query($zone: string!, $from: Time!, $to: Time!, $fromDate: Date!) { viewer { zones(filter: { zoneTag: $zone }) {
    daily: httpRequests1dGroups(limit: 400, filter: { date_geq: $fromDate }, orderBy: [date_ASC]) {
      dimensions { date } sum { requests bytes cachedRequests cachedBytes } }
    cache: httpRequestsAdaptiveGroups(limit: 100, filter: { datetime_geq: $from, datetime_lt: $to }) {
      count sum { edgeResponseBytes } dimensions { cacheStatus edgeResponseStatus } }
    agents: httpRequestsAdaptiveGroups(limit: 500, filter: { datetime_geq: $from, datetime_lt: $to }, orderBy: [count_DESC]) {
      count dimensions { userAgent } }
    blocks: httpRequestsAdaptiveGroups(limit: 500, filter: { datetime_geq: $from, datetime_lt: $to, securityAction: "block" }, orderBy: [count_DESC]) {
      count dimensions { securitySource userAgent } } } } }`;
  const r2Query = `query($account: string!, $bucket: string!, $from: Time!, $to: Time!) { viewer { accounts(filter: { accountTag: $account }) {
    r2OperationsAdaptiveGroups(limit: 100, filter: { datetime_geq: $from, datetime_lt: $to, bucketName: $bucket }) {
      sum { requests } dimensions { actionType } } } } }`;

  /**
   * Traffic over [from, to) (at most 30 days back: the adaptive datasets' window) and daily totals from `fromDate`:
   * { daily: [{ day, requests, cached, bytes, cachedBytes }], byCache: { status: { n, bytes } }, errors5xx,
   *   agents: { family: n }, blocks: { total, byRule: { label: n }, browsers, agents: { family: n } },
   *   r2: { classA, classB, byAction: { action: n } } }
   */
  async function traffic({ from, to = clock(), fromDate = from }) {
    const iso = (ms) => new Date(ms).toISOString();
    const start = Math.max(from, to - 30 * DAY + 60_000);
    const [zones, accounts] = await Promise.all([
      gql(zoneQuery, { zone: zoneId, from: iso(start), to: iso(to), fromDate: iso(fromDate).slice(0, 10) }).then((v) => v.zones[0]),
      gql(r2Query, { account: accountId, bucket, from: iso(start), to: iso(to) }).then((v) => v.accounts[0]),
    ]);
    const byCache = {};
    let errors5xx = 0;
    for (const g of zones.cache) {
      const k = g.dimensions.cacheStatus;
      byCache[k] ??= { n: 0, bytes: 0 };
      byCache[k].n += g.count;
      byCache[k].bytes += g.sum.edgeResponseBytes;
      if (g.dimensions.edgeResponseStatus >= 500) errors5xx += g.count;
    }
    const agents = {};
    for (const g of zones.agents) agents[agentFamily(g.dimensions.userAgent)] = (agents[agentFamily(g.dimensions.userAgent)] ?? 0) + g.count;
    const blocks = { total: 0, browsers: 0, byRule: {}, agents: {} };
    for (const g of zones.blocks) {
      const rule = BLOCK_RULE[g.dimensions.securitySource] ?? g.dimensions.securitySource;
      blocks.total += g.count;
      blocks.byRule[rule] = (blocks.byRule[rule] ?? 0) + g.count;
      const fam = agentFamily(g.dimensions.userAgent);
      blocks.agents[fam] = (blocks.agents[fam] ?? 0) + g.count;
      if (isBrowser(g.dimensions.userAgent)) blocks.browsers += g.count;
    }
    const r2 = { classA: 0, classB: 0, byAction: {} };
    for (const g of accounts.r2OperationsAdaptiveGroups) {
      const a = g.dimensions.actionType;
      r2.byAction[a] = (r2.byAction[a] ?? 0) + g.sum.requests;
      if (R2_CLASS_A.has(a)) r2.classA += g.sum.requests;
      else if (R2_CLASS_B.has(a)) r2.classB += g.sum.requests;
    }
    return {
      from: iso(start),
      to: iso(to),
      daily: zones.daily.map((d) => ({ day: d.dimensions.date, requests: d.sum.requests, cached: d.sum.cachedRequests, bytes: d.sum.bytes, cachedBytes: d.sum.cachedBytes })),
      byCache,
      errors5xx,
      agents,
      blocks,
      r2,
    };
  }

  return { traffic };
}

/**
 * What hasu-cf-watch alerts on, for one hour's traffic (docs/monitoring.md, "Alerts"): only what someone should act on.
 * Non-browser blocks are the rules working, so they never alert.
 */
export const WATCH_LIMITS = {
  errors5xx: 20, // Cloudflare or R2 failing: pages break
  browserBlocks: 50, // the WAF catching real visitors (a rule too tight)
  r2ClassB: 300_000, // R2 reads: ~100× a normal hour, $0.36 per million past the 10M a month free
  r2ClassA: 100_000, // R2 writes and lists: a runaway sync, $4.50 per million past the 1M free
};
export function watchAlerts(t, limits = WATCH_LIMITS) {
  const out = [];
  if (t.errors5xx >= limits.errors5xx) out.push({ reason: "errors5xx", value: t.errors5xx, limit: limits.errors5xx });
  if (t.blocks.browsers >= limits.browserBlocks) out.push({ reason: "browserBlocks", value: t.blocks.browsers, limit: limits.browserBlocks });
  if (t.r2.classB >= limits.r2ClassB) out.push({ reason: "r2ClassB", value: t.r2.classB, limit: limits.r2ClassB });
  if (t.r2.classA >= limits.r2ClassA) out.push({ reason: "r2ClassA", value: t.r2.classA, limit: limits.r2ClassA });
  return out;
}

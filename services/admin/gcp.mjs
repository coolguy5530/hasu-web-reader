// The Google APIs the admin site reads, over plain REST with the service account's token from
// the metadata server (or GCP_ACCESS_TOKEN for local runs).

export function createMetadataAuth({ fetchImpl = globalThis.fetch, localToken = process.env.GCP_ACCESS_TOKEN || "" } = {}) {
  let token = "";
  let until = 0;
  let inflight = null;
  return async function getAccessToken() {
    if (localToken) return localToken;
    if (token && Date.now() < until) return token;
    inflight ??= (async () => {
      const res = await fetchImpl("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
        headers: { "Metadata-Flavor": "Google" },
      });
      if (!res.ok) throw new Error(`metadata token HTTP ${res.status}`);
      const data = await res.json();
      token = data.access_token;
      until = Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000;
      return token;
    })().finally(() => (inflight = null));
    return inflight;
  };
}

async function call(fetchImpl, getAccessToken, url, { method = "GET", body, headers = {} } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${await getAccessToken()}`, ...(body && typeof body === "string" ? { "Content-Type": "application/json" } : {}), ...headers },
    body,
  });
  return res;
}

async function callJson(fetchImpl, getAccessToken, url, opts) {
  const res = await call(fetchImpl, getAccessToken, url, opts);
  if (!res.ok) throw new Error(`${opts?.method || "GET"} ${url.split("?")[0]}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Cloud Logging entries:list, newest first, up to `max` entries over as many pages as that takes. */
export function createLogging({ project, getAccessToken, fetchImpl = globalThis.fetch }) {
  return async function entries(filter, { max = 1000, order = "timestamp desc" } = {}) {
    const out = [];
    let pageToken;
    do {
      const page = await callJson(fetchImpl, getAccessToken, "https://logging.googleapis.com/v2/entries:list", {
        method: "POST",
        body: JSON.stringify({ resourceNames: [`projects/${project}`], filter, orderBy: order, pageSize: Math.min(1000, max - out.length), pageToken }),
      });
      out.push(...(page.entries || []));
      pageToken = page.nextPageToken;
    } while (pageToken && out.length < max);
    return out;
  };
}

/** Cloud Monitoring timeSeries.list for one metric filter, aligned into `alignSec` buckets and summed by `groupBy`. */
export function createMonitoring({ project, getAccessToken, fetchImpl = globalThis.fetch, clock = () => Date.now() }) {
  return async function series(filter, { hours = 24, alignSec = 3600, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", groupBy = [] } = {}) {
    const end = new Date(clock());
    const start = new Date(end.getTime() - hours * 3600_000);
    const q = new URLSearchParams({
      filter,
      "interval.startTime": start.toISOString(),
      "interval.endTime": end.toISOString(),
      "aggregation.alignmentPeriod": `${alignSec}s`,
      "aggregation.perSeriesAligner": aligner,
      "aggregation.crossSeriesReducer": reducer,
    });
    for (const g of groupBy) q.append("aggregation.groupByFields", g);
    const out = [];
    let pageToken = "";
    do {
      if (pageToken) q.set("pageToken", pageToken);
      const page = await callJson(fetchImpl, getAccessToken, `https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${q}`);
      out.push(...(page.timeSeries || []));
      pageToken = page.nextPageToken || "";
    } while (pageToken);
    // -> [{ labels: {..metric and resource labels..}, points: [[ms, value], ...] oldest first }]
    return out.map((s) => ({
      labels: { ...s.resource?.labels, ...s.metric?.labels },
      points: (s.points || [])
        .map((p) => [Date.parse(p.interval.endTime), Number(p.value.int64Value ?? p.value.doubleValue ?? 0)])
        .reverse(),
    }));
  };
}

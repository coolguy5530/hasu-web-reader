// The Google APIs the admin and beta sites use, over plain REST with the service account's token from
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

/**
 * One Cloud Storage bucket over the JSON API: the beta site's files, its tester list and feedback reports
 * (services/beta/, docs/beta.md). get() returns the raw Response (to stream) or null for a missing object.
 */
export function createStorage({ bucket, getAccessToken, fetchImpl = globalThis.fetch }) {
  const base = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o`;
  const obj = (name) => `${base}/${encodeURIComponent(name)}`;
  async function get(name, { headers } = {}) {
    const res = await call(fetchImpl, getAccessToken, `${obj(name)}?alt=media`, { headers });
    if (res.status === 404) return null;
    if (!res.ok && res.status !== 304) throw new Error(`GET gs://${bucket}/${name}: HTTP ${res.status}`);
    return res;
  }
  return {
    get,
    /** { data, generation } or null; pass `generation` to put() so it fails if someone wrote in between. */
    async getJson(name) {
      const res = await get(name);
      return res ? { data: await res.json(), generation: res.headers.get("x-goog-generation") } : null;
    },
    /** Writes an object. ifGenerationMatch "0" = only if it doesn't exist yet; a lost race throws with status 412. */
    async put(name, body, contentType, { ifGenerationMatch } = {}) {
      const q = new URLSearchParams({ uploadType: "media", name });
      if (ifGenerationMatch != null) q.set("ifGenerationMatch", String(ifGenerationMatch));
      const res = await call(fetchImpl, getAccessToken, `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?${q}`, {
        method: "POST",
        body,
        headers: { "Content-Type": contentType },
      });
      if (!res.ok) throw Object.assign(new Error(`PUT gs://${bucket}/${name}: HTTP ${res.status}`), { status: res.status });
      return res.json();
    },
    /** Objects under `prefix` ({ name, size, updated }), in name order, up to `max`. */
    async list(prefix, { max = 1000 } = {}) {
      const out = [];
      let pageToken = "";
      do {
        const q = new URLSearchParams({ prefix, fields: "items(name,size,updated),nextPageToken", maxResults: String(Math.min(1000, max - out.length)) });
        if (pageToken) q.set("pageToken", pageToken);
        const page = await callJson(fetchImpl, getAccessToken, `${base}?${q}`);
        out.push(...(page.items || []));
        pageToken = page.nextPageToken || "";
      } while (pageToken && out.length < max);
      return out;
    },
  };
}

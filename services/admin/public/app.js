// The admin page: sign in, then Overview, Loads, Reading, Gacha, Viewer, Stage, Events, Feedback, Testers and Karaoke tabs fed by the server's /api
// routes (server.mjs).
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtInt = (n) => (n == null ? "–" : Number(n).toLocaleString());
const fmtBytes = (n) => {
  if (n == null) return "–";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) (n /= 1000), i++;
  return `${n.toFixed(n < 10 && i ? 1 : 0)} ${u[i]}`;
};
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "–");

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) {
    showSignIn();
    throw new Error("signed out");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---- charts: plain SVG, enough for a few dozen bars or points ----

const COLORS = { ok: "var(--ok)", warn: "var(--warn)", bad: "var(--bad)", info: "var(--info)", pink: "var(--pink)", dim: "var(--dim)" };

/** Stacked daily bars. rows: [{ day, ...values }], series: [{ key, label, color }]. */
function barChart(rows, series, { height = 140, width = 600 } = {}) {
  const W = width;
  const pad = { l: 30, r: 6, t: 8, b: 18 };
  const max = Math.max(1, ...rows.map((r) => series.reduce((n, s) => n + (r[s.key] || 0), 0)));
  const bw = (W - pad.l - pad.r) / Math.max(1, rows.length);
  const y = (v) => pad.t + (height - pad.t - pad.b) * (1 - v / max);
  let out = `<svg viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img">`;
  for (const v of [0, max / 2, max]) {
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pad.l - 4}" y="${y(v) + 3}" text-anchor="end">${Math.round(v)}</text>`;
  }
  rows.forEach((r, i) => {
    let acc = 0;
    const x = pad.l + i * bw + bw * 0.12;
    const tip = [r.label ?? r.day, ...series.map((s) => `${s.label}: ${r[s.key] || 0}`)].join("\n");
    out += `<g><title>${esc(tip)}</title>`;
    for (const s of series) {
      const v = r[s.key] || 0;
      if (v) out += `<rect x="${x}" width="${bw * 0.76}" y="${y(acc + v)}" height="${y(acc) - y(acc + v)}" fill="${COLORS[s.color] || s.color}"/>`;
      acc += v;
    }
    out += `<rect x="${x}" width="${bw * 0.76}" y="${pad.t}" height="${height - pad.t - pad.b}" fill="transparent"/></g>`;
    if (i % Math.max(1, Math.ceil((rows.length * 44) / W)) === 0) {
      out += `<text x="${x + bw * 0.38}" y="${height - 5}" text-anchor="middle">${esc(r.label ?? r.day.slice(5))}</text>`;
    }
  });
  return out + "</svg>" + legend(series);
}

/** Lines over time. lines: [{ label, color, points: [[ms, v], ...] }]. */
function lineChart(lines, { height = 140, unit = "", width = 600 } = {}) {
  const W = width;
  const pad = { l: 40, r: 6, t: 8, b: 18 };
  const all = lines.flatMap((l) => l.points);
  if (!all.length) return `<p class="dim">No data.</p>`;
  const t0 = Math.min(...all.map((p) => p[0]));
  const t1 = Math.max(...all.map((p) => p[0]));
  const max = Math.max(1e-9, ...all.map((p) => p[1]));
  const x = (t) => pad.l + (W - pad.l - pad.r) * ((t - t0) / Math.max(1, t1 - t0));
  const y = (v) => pad.t + (height - pad.t - pad.b) * (1 - v / max);
  const num = (v) => (max >= 100 ? Math.round(v).toLocaleString() : +v.toFixed(2));
  let out = `<svg viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img">`;
  for (const v of [0, max / 2, max]) {
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pad.l - 4}" y="${y(v) + 3}" text-anchor="end">${num(v)}${unit}</text>`;
  }
  for (const t of [t0, (t0 + t1) / 2, t1]) {
    out += `<text x="${x(t)}" y="${height - 5}" text-anchor="middle">${esc(new Date(t).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit" }))}</text>`;
  }
  for (const l of lines) {
    const d = l.points.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    out += `<path d="${d}" fill="none" stroke="${COLORS[l.color] || l.color}" stroke-width="1.6"><title>${esc(l.label)}</title></path>`;
  }
  return out + "</svg>" + legend(lines);
}

/**
 * Charts are drawn at their panel's real width (an SVG scaled to fit would scale its text too):
 * chart(draw) leaves a placeholder, drawCharts() fills them in once the panels are laid out.
 */
const pending = new Map();
let chartSeq = 0;
function chart(draw) {
  const id = `c${chartSeq++}`;
  pending.set(id, draw);
  return `<div class="chart" data-chart="${id}"></div>`;
}
function drawCharts(root) {
  for (const el of root.querySelectorAll(".chart[data-chart]")) {
    const draw = pending.get(el.dataset.chart);
    if (draw) el.innerHTML = draw(Math.max(240, Math.floor(el.clientWidth)));
  }
  // forget charts no tab shows any more (a tab re-rendered), keeping the other tabs' for resizes
  for (const id of pending.keys()) if (!document.querySelector(`.chart[data-chart="${id}"]`)) pending.delete(id);
}
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => drawCharts(document), 150);
});

const legend = (series) =>
  `<div class="legend">${series.map((s) => `<span><i style="background:${COLORS[s.color] || s.color}"></i>${esc(s.label)}</span>`).join("")}</div>`;

/** A ranked table with inline bars: entries of { label: count }. */
function rankTable(counts, { limit = 12, head = "", empty = "None." } = {}) {
  const rows = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]).slice(0, limit);
  if (!rows.length) return `<p class="dim">${esc(empty)}</p>`;
  const max = rows[0][1];
  return `<table>${head ? `<tr><th>${esc(head)}</th><th class="num">#</th><th style="width:35%"></th></tr>` : ""}${rows
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${fmtInt(v)}</td><td><div class="bar" style="width:${(100 * v) / max}%"></div></td></tr>`)
    .join("")}</table>`;
}

const failed = (part) => part && !Array.isArray(part) && part.error;
const partError = (part) => `<p class="error">Couldn't read this: ${esc(part.error)}</p>`;

// ---- Overview ----

let overviewDays = 14;
async function renderOverview() {
  const el = $("#overview");
  el.innerHTML = `<div class="toolbar">Last <select id="days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === overviewDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="reload">Reload</button><span id="gen"></span></div><p class="dim">Loading…</p>`;
  $("#days").onchange = (e) => ((overviewDays = Number(e.target.value)), renderOverview());
  $("#reload").onclick = renderOverview;
  let o;
  try {
    o = await api(`/api/overview?days=${overviewDays}`);
  } catch (e) {
    el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  $("#gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)`;
  const lo = o.liveOpens;
  const totalOpens = failed(lo) ? null : lo.days.reduce((n, d) => n + d.opens, 0);
  const distinctLives = failed(lo) ? null : Object.keys(lo.lives || {}).length;
  const assetsBytes = !failed(o.storage) ? o.storage["hasu-archive-assets"] ?? null : null;
  const panels = [];
  panels.push(`<div class="panel wide"><div class="stats">
    <div class="stat"><b>${fmtInt(totalOpens)}</b><span>lives opened (not localhost)</span></div>
    <div class="stat"><b>${fmtInt(distinctLives)}</b><span>distinct lives opened</span></div>
    <div class="stat"><b>${fmtBytes(assetsBytes)}</b><span>GCS asset bucket (private archive, dump; campus builds)</span></div>
  </div></div>`);
  if (failed(lo)) panels.push(`<div class="panel wide"><h2>Lives opened</h2>${partError(lo)}</div>`);
  else {
    panels.push(`<div class="panel"><h2>Lives opened per day (not localhost)</h2>${chart((width) => barChart(lo.days, [{ key: "opens", label: "viewer loads of a live's index.json", color: "pink" }], { width, height: 120 }))}</div>`);
    panels.push(`<div class="panel"><h2>Most opened lives</h2>${rankTable(lo.lives, { empty: "No opens." })}</div>`);
    panels.push(`<div class="panel"><h2>Opened from</h2>${rankTable(lo.sites, { empty: "–" })}</div>`);
  }
  const reqColor = { "2xx": "ok", "3xx": "info", "4xx": "warn", "5xx": "bad" };
  panels.push(`<div class="panel wide"><h2>Signer requests (${overviewDays > 2 ? "per 6 h" : "per hour"}, by status class)</h2>${
    failed(o.requests) ? partError(o.requests)
      : chart((width) => lineChart(o.requests.map((r) => ({ label: r.labels.response_code_class || "?", color: reqColor[r.labels.response_code_class] || "dim", points: r.points })), { width }))
  }</div>`);
  panels.push(`<div class="panel"><h2>Signer latency, p95</h2>${failed(o.latency) ? partError(o.latency) : chart((width) => lineChart(o.latency.map((l) => ({ label: "p95", color: "info", points: l.points })), { width, unit: " ms" }))}</div>`);
  panels.push(`<div class="panel"><h2>Signer instances (max)</h2>${failed(o.instances) ? partError(o.instances) : chart((width) => lineChart(o.instances.map((l) => ({ label: l.labels.state || "instances", color: l.labels.state === "idle" ? "dim" : "ok", points: l.points })), { width }))}</div>`);
  panels.push(`<div class="panel"><h2>Bucket sizes</h2>${
    failed(o.storage) ? partError(o.storage)
      : `<table>${Object.entries(o.storage).filter(([b]) => b.startsWith("hasu-")).sort().map(([b, n]) => `<tr><td>${esc(b)}</td><td class="num">${fmtBytes(n)}</td></tr>`).join("")}</table><p class="dim">Measured once a day by Cloud Storage.</p>`
  }</div>`);
  if (o.cf) panels.push(...r2Panels(o.cf));
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  drawCharts(el);
  $("#days").onchange = (e) => ((overviewDays = Number(e.target.value)), renderOverview());
  $("#reload").onclick = renderOverview;
}

/** The assets on R2 behind Cloudflare (since the switch, 2026-12-30, #753; the only copy since #755). */
function r2Panels(cf) {
  if (failed(cf)) return [`<div class="panel wide"><h2>Assets on R2</h2>${partError(cf)}</div>`];
  const sum = (k) => Object.values(cf.byCache).reduce((n, c) => n + c[k], 0);
  const requests = sum("n");
  const bytes = sum("bytes");
  return [
    `<div class="panel wide"><h2>Assets on R2 (assets.hasu-archive.com)</h2><div class="stats">
      <div class="stat"><b>${fmtInt(requests)}</b><span>requests</span></div>
      <div class="stat"><b>${fmtBytes(bytes)}</b><span>sent</span></div>
      <div class="stat"><b>${cf.cachedShare == null ? "–" : `${Math.round(100 * cf.cachedShare)}%`}</b><span>of it from Cloudflare's cache</span></div>
      <div class="stat"><b>${fmtInt(cf.errors5xx)}</b><span>5xx errors</span></div>
      <div class="stat"><b>${fmtInt(cf.blocks.total)}</b><span>blocked (${fmtInt(cf.blocks.browsers)} from browsers, ${fmtInt(cf.blocks.browserIps)}${cf.blocks.browserIpsFloor ? "+" : ""} addresses)</span></div>
      <div class="stat"><b>${fmtInt(cf.r2.classB)} / ${fmtInt(cf.r2.classA)}</b><span>R2 reads / writes</span></div>
    </div><p class="dim">From ${fmtTime(cf.from)}. Cloudflare's numbers; R2 bills reads and writes past its free tier, not bytes. Writes are uploads (and the campus builds' mirror).</p></div>`,
    `<div class="panel"><h2>Requests per day</h2>${chart((width) => barChart(
      cf.daily.map((d) => ({ day: d.day, cached: d.cached, rest: d.requests - d.cached })),
      [{ key: "cached", label: "from cache", color: "ok" }, { key: "rest", label: "from R2, or refused", color: "info" }],
      { width, height: 120 }
    ))}</div>`,
    `<div class="panel"><h2>Downloading with</h2>${rankTable(cf.agents, { empty: "No requests." })}</div>`,
    `<div class="panel"><h2>Blocked</h2>${rankTable(cf.blocks.byRule, { empty: "Nothing blocked." })}${
      cf.blocks.total ? rankTable(cf.blocks.agents, { head: "user agent", limit: 8 }) : ""
    }</div>`,
  ];
}

// ---- Loads ----

const fmtSec = (ms) => (ms == null ? "–" : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : "–");
const per100 = (n, of) => (of ? (Math.round((1000 * n) / of) / 10).toString() : "–");
const fmtDur = (s) => (s == null ? "–" : s < 120 ? `${s} s` : `${Math.round(s / 60)} min`);
const PAGE_NAMES = { story: ["Story reader", "line", "part"], live: ["Choreo viewer", "frame", "live"] };
const KIND_ORDER = ["js", "data", "costume", "motion", "stage", "audio", "video", "image", "other"];

/**
 * Load times over time: every visit as a dot (by device), p50 and p95 per bucket, and the merged PRs as faint
 * lines (prs: [{ t, number, title, url }]). The x axis runs from `t0` to `t1`; the y axis stops at about the
 * 98th percentile so one stuck visit doesn't flatten the rest (slower dots sit on the top edge).
 */
function timeChart({ points, series, prs, t0, t1 }, { width = 600, height = 220 } = {}) {
  const W = width;
  const pad = { l: 40, r: 8, t: 14, b: 18 };
  const secs = points.map((p) => p[1] / 1000).sort((a, b) => a - b);
  const max = Math.max(5, (secs[Math.floor(secs.length * 0.98)] ?? 5) * 1.15);
  const x = (t) => pad.l + (W - pad.l - pad.r) * ((t - t0) / Math.max(1, t1 - t0));
  const y = (v) => pad.t + (height - pad.t - pad.b) * (1 - Math.min(v, max) / max);
  let out = `<svg viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img">`;
  for (const v of [0, max / 2, max]) {
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pad.l - 4}" y="${y(v) + 3}" text-anchor="end">${v.toFixed(max < 20 ? 1 : 0)} s</text>`;
  }
  for (const t of [t0, (t0 + t1) / 2, t1]) {
    out += `<text x="${x(t)}" y="${height - 5}" text-anchor="middle">${esc(new Date(t).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit" }))}</text>`;
  }
  for (const pr of prs) out += `<line x1="${x(pr.t)}" x2="${x(pr.t)}" y1="${pad.t - 10}" y2="${height - pad.b}" stroke="var(--dim)" stroke-opacity="0.35"/>`;
  const dot = { p: "var(--pink)", t: "var(--violet)", d: "var(--ok)" };
  for (const [t, ms, d] of points) out += `<circle cx="${x(t).toFixed(1)}" cy="${y(ms / 1000).toFixed(1)}" r="2.5" fill="${dot[d] || dot.d}" fill-opacity="0.6"/>`;
  for (const [key, color] of [["p50", "var(--info)"], ["p95", "var(--warn)"]]) {
    const pts = series.filter((b) => b.n).map((b) => `${x(b.t + (series[1]?.t - series[0]?.t || 0) / 2).toFixed(1)},${y(b[key] / 1000).toFixed(1)}`);
    if (pts.length > 1) out += `<polyline points="${pts.join(" ")}" fill="none" stroke="${color}" stroke-width="1.8"/>`;
  }
  return out + "</svg>" + legend([
    { label: "phone", color: "pink" }, { label: "tablet", color: "var(--violet)" }, { label: "desktop", color: "ok" },
    { label: "p50", color: "info" }, { label: "p95", color: "warn" }, { label: "merged PR (hover or tap)", color: "dim" },
  ]);
}

/**
 * Hover or tap a time chart: the PRs merged nearest that moment (within 10 px), as links, in a tip under the chart.
 * The listeners sit on the chart's box, which survives redraws on resize.
 */
function wirePrTip(box, { prs, t0, t1 }) {
  const tip = box.nextElementSibling;
  const near = (clientX) => {
    const r = box.getBoundingClientRect();
    const svgW = r.width;
    const px = (t) => 40 + (svgW - 48) * ((t - t0) / Math.max(1, t1 - t0));
    const at = clientX - r.left;
    return prs.map((pr) => [Math.abs(px(pr.t) - at), pr]).filter(([d]) => d <= 10).sort((a, b) => a[0] - b[0]).slice(0, 6).map(([, pr]) => pr);
  };
  let pinned = false;
  box.style.position = "relative";
  const show = (list) => {
    box.querySelectorAll(".pr-hl").forEach((n) => n.remove());
    const w = box.getBoundingClientRect().width;
    for (const pr of list.slice(0, 1)) {
      const hl = document.createElement("div");
      hl.className = "pr-hl";
      hl.style.left = `${40 + (w - 48) * ((pr.t - t0) / Math.max(1, t1 - t0))}px`;
      hl.style.height = `${(box.querySelector("svg")?.getBoundingClientRect().height ?? 220) - 22}px`; // the plot, not the legend
      box.append(hl);
    }
    tip.innerHTML = list.length
      ? list.map((pr) => `<div><a href="${esc(pr.url)}" target="_blank" rel="noopener">#${pr.number}</a> ${esc(pr.title)} <span class="dim">${fmtTime(new Date(pr.t).toISOString())}</span></div>`).join("")
      : "";
  };
  box.onpointermove = (e) => !pinned && e.pointerType === "mouse" && show(near(e.clientX));
  box.onpointerleave = () => !pinned && show([]);
  box.onclick = (e) => {
    const list = near(e.clientX);
    pinned = list.length > 0;
    show(list);
  };
}

/** Docs-only PRs say nothing about load times: hidden unless the filter asks for them. `#123` picks that PR. */
function prMatches(pr, raw) {
  const q = raw.trim();
  if (!q) return !/^docs\b/i.test(pr.title);
  if (/^#\d+$/.test(q)) return `#${pr.number}` === q;
  return pr.title.toLowerCase().includes(q.toLowerCase());
}

let loadsDays = 7;
let loadsSeq = 0;
let prFilter = "";
let lastLoads = null; // { days, o }: the filter redraws from it without asking the server again
async function renderLoads({ cachedOnly = false } = {}) {
  const el = $("#loads");
  const seq = ++loadsSeq;
  if (cachedOnly && lastLoads?.days === loadsDays) return drawLoads(el, lastLoads.o);
  el.innerHTML = `<div class="toolbar">Last <select id="ld-days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === loadsDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="ld-reload">Reload</button><span id="ld-gen"></span></div><p class="dim">Loading…</p>`;
  const wire = () => {
    $("#ld-days").onchange = (e) => ((loadsDays = Number(e.target.value)), renderLoads());
    $("#ld-reload").onclick = renderLoads;
  };
  wire();
  let o;
  try {
    o = await api(`/api/loads?days=${loadsDays}`);
  } catch (e) {
    if (seq === loadsSeq) el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (seq !== loadsSeq) return; // a newer choice of days is loading
  lastLoads = { days: loadsDays, o };
  drawLoads(el, o);
}

function drawLoads(el, o) {
  const wire = () => {
    $("#ld-days").onchange = (e) => ((loadsDays = Number(e.target.value)), renderLoads());
    $("#ld-reload").onclick = renderLoads;
  };
  if (!el.querySelector(".toolbar")) el.innerHTML = `<div class="toolbar"></div>`;
  el.querySelector(".toolbar").innerHTML = `Last <select id="ld-days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === loadsDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="ld-reload">Reload</button><span id="ld-gen"></span>`;
  $("#ld-gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)${o.capped ? " · only the newest 5,000 reports" : ""}`;
  const panels = [];
  const prsFailed = !Array.isArray(o.prs);
  const allPrs = prsFailed ? [] : o.prs.map((pr) => ({ ...pr, t: Date.parse(pr.mergedAt) }));
  const shownPrs = allPrs.filter((pr) => prMatches(pr, prFilter));
  const timeCharts = [];
  panels.push(`<div class="panel wide"><div class="toolbar" style="margin:0">PRs on the charts: <input id="ld-prs" placeholder="all but docs; filter by title or #number" value="${esc(prFilter)}" style="flex:1;min-width:12rem"> <span class="dim">${prsFailed ? `couldn't read GitHub: ${esc(o.prs?.error)}` : `${shownPrs.length} of ${allPrs.length} merged in this window`}</span></div>
    <details><summary class="dim">List them</summary><table>${shownPrs
      .map((pr) => `<tr><td class="dim" style="white-space:nowrap">${fmtTime(pr.mergedAt)}</td><td><a href="${esc(pr.url)}" target="_blank" rel="noopener">#${pr.number}</a> ${esc(pr.title)}</td></tr>`)
      .join("")}</table></details></div>`);
  for (const [page, [name, first, unit]] of Object.entries(PAGE_NAMES)) {
    const p = o.pages[page];
    if (!p) {
      panels.push(`<div class="panel wide"><h2>${name}</h2><p class="dim">No reports in this window.</p></div>`);
      if (o.tabEnds?.[page]) panels.push(tabEndsPanel(o.tabEnds[page], unit)); // (ends a later visit to the other page carried)
      continue;
    }
    panels.push(`<div class="panel wide"><h2>${name}</h2><div class="stats">
      <div class="stat"><b>${fmtSec(p.p50)}</b><span>time to the first ${first}, p50</span></div>
      <div class="stat"><b>${fmtSec(p.p95)}</b><span>p95</span></div>
      <div class="stat"><b>${fmtInt(p.loads)}</b><span>visits</span></div>
      <div class="stat"><b>${pct(p.left, p.loads)}</b><span>left before the first ${first}</span></div>
      <div class="stat"><b>${pct(p.hidden, p.loads)}</b><span>backgrounded while loading (not in p50/p95)</span></div>
      <div class="stat"><b>${pct(p.stalled, p.shown)}</b><span>with an audio stall (first 30 s)</span></div>
      <div class="stat"><b>${pct(p.astc, p.shown)}</b><span>ASTC</span></div>
    </div></div>`);
    panels.push(tabEndsPanel(o.tabEnds?.[page], unit));
    const step = p.step || 86_400_000;
    const t0 = p.series[0]?.t ?? Date.now() - loadsDays * 86_400_000;
    const t1 = Date.parse(o.generatedAt);
    const view = { points: p.points, series: p.series, prs: shownPrs.filter((pr) => pr.t >= t0 && pr.t <= t1), t0, t1 };
    const chartHtml = chart((width) => timeChart(view, { width }));
    timeCharts.push([chartHtml.match(/data-chart="([^"]+)"/)[1], view]);
    panels.push(`<div class="panel wide"><h2>Time to the first ${first} over time (p50 / p95 per ${step >= 86_400_000 ? "day" : `${step / 3_600_000} h`})</h2>${chartHtml}<div class="pr-tip"></div></div>`);
    panels.push(`<div class="panel"><h2>By device and connection</h2><table><tr><th>Device</th><th>Connection</th><th class="num">Visits</th><th class="num">p50</th><th class="num">p95</th><th class="num">Left</th></tr>${p.groups
      .map((g) => `<tr><td>${esc(g.device)}</td><td>${esc(g.net)}</td><td class="num">${fmtInt(g.n + g.left)}</td><td class="num">${fmtSec(g.p50)}</td><td class="num">${fmtSec(g.p95)}</td><td class="num">${pct(g.left, g.n + g.left)}</td></tr>`)
      .join("")}</table><p class="dim">Connection is the browser's estimate (Chrome and Android only; Safari: unknown).</p>
      <h2>By browser cache</h2><table><tr><th></th><th class="num">Visits</th><th class="num">p50</th><th class="num">p95</th></tr>${["cold", "warm", "unknown"]
        .filter((k) => p.cache[k])
        .map((k) => `<tr><td>${k === "cold" ? "first visit (JS downloaded)" : k === "warm" ? "JS from cache" : "unknown"}</td><td class="num">${fmtInt(p.cache[k].n)}</td><td class="num">${fmtSec(p.cache[k].p50)}</td><td class="num">${fmtSec(p.cache[k].p95)}</td></tr>`)
        .join("")}</table></div>`);
    panels.push(`<div class="panel"><h2>Where the time goes (median per visit)</h2><table><tr><th>Kind</th><th class="num">In</th><th class="num">Busy</th><th class="num">Last done</th><th class="num">Bytes</th></tr>${KIND_ORDER.filter((k) => p.kinds[k])
      .map((k) => {
        const v = p.kinds[k];
        return `<tr><td>${k}</td><td class="num">${pct(v.n, p.shown)}</td><td class="num">${fmtSec(v.ms)}</td><td class="num">${fmtSec(v.end)}</td><td class="num">${fmtBytes(v.bytes)}</td></tr>`;
      })
      .join("")}</table><p class="dim">Requests started before the first ${first}. Busy: time any of them was downloading. Last done: when the last one arrived. Bytes: what was downloaded (Resource Timing, since the CDN allows it), or for older reports the bucket's Content-Length (cache hits included; images and audio none).</p></div>`);
    panels.push(`<div class="panel"><h2>Most opened ${unit}s</h2><table><tr><th>${unit}</th><th class="num">Visits</th><th class="num">p50</th><th class="num">p95</th></tr>${p.ids
      .map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${fmtInt(r.n)}</td><td class="num">${fmtSec(r.p50)}</td><td class="num">${fmtSec(r.p95)}</td></tr>`)
      .join("")}</table></div>`);
  }
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  drawCharts(el);
  for (const [id, view] of timeCharts) wirePrTip(el.querySelector(`.chart[data-chart="${id}"]`), view);
  wire();
  let filterTimer;
  $("#ld-prs").oninput = (e) => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      prFilter = e.target.value;
      const at = e.target.selectionStart;
      renderLoads({ cachedOnly: true }); // synchronous from lastLoads: no keystroke lands on a missing input
      const input = $("#ld-prs");
      input?.focus();
      input?.setSelectionRange(at, at);
    }, 250);
  };
}

/** Pages that ended without closing (the signer's tab-end events, src/tabEnds.ts), per 100 visits. */
function tabEndsPanel(t, unit) {
  const head = `<h2>Pages that ended without closing</h2>`;
  const note = `<p class="dim">Counted by the next page in the same tab: killed on screen (Safari over its memory limit, a crash) reloads at once; killed in the background (the system reclaiming it, or the browser quit) when the reader comes back; discarded: Chrome and Edge reloading a tab they dropped. Per 100 visits of the same kind. Reports from before 2026-12-18 have no browser.</p>`;
  if (!t || !(t.ends.killed + t.ends["killed-hidden"] + t.ends.discarded)) return `<div class="panel wide">${head}<p class="dim">None in this window.</p>${note}</div>`;
  const k = t.killed;
  return `<div class="panel wide">${head}<div class="stats">
      <div class="stat"><b>${per100(t.ends.killed, t.visits)}</b><span>killed on screen per 100 visits (${fmtInt(t.ends.killed)})</span></div>
      <div class="stat"><b>${per100(t.ends["killed-hidden"], t.visits)}</b><span>killed in the background (${fmtInt(t.ends["killed-hidden"])})</span></div>
      <div class="stat"><b>${per100(t.ends.discarded, t.visits)}</b><span>discarded (${fmtInt(t.ends.discarded)})</span></div>
      <div class="stat"><b>${fmtDur(k.ranS)}</b><span>killed on screen after, median</span></div>
      ${unit === "part" ? `<div class="stat"><b>${k.parts ?? "–"}</b><span>parts opened by then, median</span></div>` : ""}
      <div class="stat"><b>${k.heapMB == null ? "–" : `${fmtInt(k.heapMB)} MB`}</b><span>JS heap by then, median (Chrome only)</span></div>
    </div>
    <table><tr><th>Device</th><th>OS</th><th>Browser</th><th class="num">Visits</th><th class="num">Killed on screen</th><th class="num">In background</th><th class="num">Discarded</th></tr>${t.groups
      .map((g) => `<tr><td>${esc(g.device)}</td><td>${esc(g.os)}</td><td>${esc(g.browser)}</td><td class="num">${fmtInt(g.visits)}</td><td class="num">${fmtInt(g.killed)}</td><td class="num">${fmtInt(g["killed-hidden"])}</td><td class="num">${fmtInt(g.discarded)}</td></tr>`)
      .join("")}</table>
    ${t.ids.length ? `<h2>Killed on screen in</h2><table><tr><th>${unit}</th><th class="num">Times</th></tr>${t.ids.map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${fmtInt(r.n)}</td></tr>`).join("")}</table>` : ""}
    <details><summary class="dim">Latest</summary><table>${t.recent
      .map((r) => `<tr><td class="dim" style="white-space:nowrap">${fmtTime(r.t)}</td><td>${esc(r.how)}</td><td>${esc(r.id ?? "")}${r.line ? ` line ${fmtInt(r.line)}` : ""}</td><td class="num">${fmtDur(r.ranS)}</td><td>${esc([r.device, r.os, r.browser].filter(Boolean).join(" · "))}</td></tr>`)
      .join("")}</table></details>${note}</div>`;
}

// ---- Reading ----

let readingDays = 7;
let readingSeq = 0;
async function renderReading() {
  const el = $("#reading");
  const seq = ++readingSeq;
  el.innerHTML = `<div class="toolbar">Last <select id="rd-days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === readingDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="rd-reload">Reload</button><span id="rd-gen"></span></div><p class="dim">Loading…</p>`;
  const wire = () => {
    $("#rd-days").onchange = (e) => ((readingDays = Number(e.target.value)), renderReading());
    $("#rd-reload").onclick = renderReading;
  };
  wire();
  let o;
  try {
    o = await api(`/api/reading?days=${readingDays}`);
  } catch (e) {
    if (seq === readingSeq) el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (seq !== readingSeq) return;
  $("#rd-gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)${o.capped ? " · only the newest 5,000 reports" : ""}`;
  const share = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
  const finished = Object.values(o.devices).reduce((n, d) => n + d.finished, 0);
  const panels = [`<div class="panel wide"><div class="stats">
    <div class="stat"><b>${fmtInt(o.readers)}</b><span>parts opened</span></div>
    <div class="stat"><b>${pct(finished, o.readers)}</b><span>read to the end</span></div>
    ${Object.entries(o.devices).map(([d, v]) => `<div class="stat"><b>${share(v.reach)}</b><span>median read, ${esc(d)} (${pct(v.finished, v.readers)} to the end)</span></div>`).join("")}
  </div><p class="dim">One reader = one part opened in one page load. "Read" is the furthest line reached, as a share of the part's lines.</p></div>`];
  // a bar of 10 cells per part: the share of readers who started at line 1 still reading at each tenth
  const curve = (c) => `<span class="curve">${c.slice(1).map((v) => `<i style="height:${Math.max(1, Math.round(14 * (v ?? 0)))}px" title="${share(v)}"></i>`).join("")}</span>`;
  panels.push(`<div class="panel wide"><h2>By part</h2>${o.parts.length ? `<table><tr><th>Part</th><th class="num">Readers</th><th class="num">From line 1</th><th class="num">Median read</th><th class="num">To the end</th><th class="num">Median time</th><th>Still reading at 10%…100%</th></tr>${o.parts
    .map((r) => `<tr><td>${esc(r.part)}</td><td class="num">${fmtInt(r.readers)}</td><td class="num">${fmtInt(r.fromStart)}</td><td class="num">${share(r.reach)}</td><td class="num">${pct(r.finished, r.readers)}</td><td class="num">${r.minutes == null ? "–" : `${r.minutes.toFixed(1)} min`}</td><td>${r.fromStart ? curve(r.curve) : ""}</td></tr>`)
    .join("")}</table>` : `<p class="dim">No reports in this window.</p>`}</div>`);
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  wire();
}

// ---- Gacha ----

let gachaDays = 7;
let gachaSeq = 0;
const GACHA_LOAD_NAMES = {
  code: "Code", data: "Catalog data", anim: "Animation data", tex: "Animation textures", pack: "Pack art", card: "Card art and icons",
  item: "Gift items", banner: "Banners", top: "Top stills", "movie-top": "Top movies", "movie-ur": "UR movies", bgm: "BGM", se: "Sound effects",
  voice: "Voices", ui: "UI sprites", other: "Other",
};
const GACHA_WAIT_NAMES = { pull: "Before a pull", card: "A card or UR movie mid-pull", bgm: "BGM", top: "Top screen", result: "Result art" };
async function renderGacha() {
  const el = $("#gacha");
  const seq = ++gachaSeq;
  el.innerHTML = `<div class="toolbar">Last <select id="gc-days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === gachaDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="gc-reload">Reload</button><span id="gc-gen"></span></div><p class="dim">Loading…</p>`;
  const wire = () => {
    $("#gc-days").onchange = (e) => ((gachaDays = Number(e.target.value)), renderGacha());
    $("#gc-reload").onclick = renderGacha;
  };
  wire();
  let o;
  try {
    o = await api(`/api/gacha?days=${gachaDays}`);
  } catch (e) {
    if (seq === gachaSeq) el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (seq !== gachaSeq) return;
  $("#gc-gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)${o.capped ? " · only the newest 5,000 reports" : ""}`;
  const ms = (v) => (v == null ? "–" : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`);
  const sites = Object.entries(o.sites).sort((a, b) => b[1].visits - a[1].visits);
  const panels = sites.length
    ? sites.map(([site, v]) => {
        const label = /beta/.test(site) ? `Beta (${site})` : /github\.io/.test(site) ? `The site (${site})` : site;
        const loads = `<table><tr><th>Kind</th><th class="num">Loads</th><th class="num">Data</th><th class="num">p50</th><th class="num">p95</th><th class="num">Failed</th><th class="num">Cut off</th></tr>${v.loads
          .map((l) => `<tr><td>${esc(GACHA_LOAD_NAMES[l.kind] ?? l.kind)}</td><td class="num">${fmtInt(l.n)}</td><td class="num">${fmtBytes(l.bytes)}</td><td class="num">${ms(l.p50)}</td><td class="num">${ms(l.p95)}</td><td class="num">${l.err ? `${fmtInt(l.err)} (${pct(l.err, l.n)})` : "–"}</td><td class="num">${l.ab ? `${fmtInt(l.ab)} (${pct(l.ab, l.n)})` : "–"}</td></tr>`)
          .join("")}</table>`;
        const waits = `<table><tr><th>Waiting for</th><th>Device</th><th class="num">Waits</th><th class="num">Pill shown</th><th class="num">p50</th><th class="num">p95</th><th class="num">Left mid-way</th></tr>${v.waits
          .map((w) => `<tr${w.device === "all" ? ' class="strong"' : ""}><td>${w.device === "all" ? esc(GACHA_WAIT_NAMES[w.wait] ?? w.wait) : ""}</td><td>${esc(w.device)}</td><td class="num">${fmtInt(w.n)}</td><td class="num">${pct(w.shown, w.n)}</td><td class="num">${ms(w.p50)}</td><td class="num">${ms(w.p95)}</td><td class="num">${w.ab ? fmtInt(w.ab) : "–"}</td></tr>`)
          .join("")}</table>`;
        return `<div class="panel wide"><h2>${esc(label)}</h2><div class="stats">
          <div class="stat"><b>${fmtInt(v.visits)}</b><span>page loads</span></div>
          <div class="stat"><b>${fmtInt(v.pulls)}</b><span>pulls</span></div>
          <div class="stat"><b>${fmtInt(v.cards)}</b><span>cards drawn</span></div>
          ${Object.entries(v.devices).map(([d, n]) => `<div class="stat"><b>${fmtInt(n)}</b><span>${esc(d)}</span></div>`).join("")}
        </div><h3>Loads by kind</h3>${loads}<h3>Waits (what the loading pill covered)</h3>${waits || ""}
        <p class="dim">Times from the browsers' Resource Timing; p50 / p95 from merged histograms (100 ms … 10 s bins). A wait shows the pill after 200 ms.</p></div>`;
      })
    : [`<div class="panel wide"><p class="dim">No gacha reports in this window.</p></div>`];
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  wire();
}

// ---- Viewer: the character viewer's backgrounds and failures (the signer's viewer-report events) ----

const BG_NAMES = { story: "Story", room: "Room", transparent: "Transparent", none: "None", own: "Your picture" };
const FAIL_NAMES = {
  background: "A background didn't load",
  room: "A room didn't load",
  ownOpen: "Couldn't open their picture",
  ownStore: "Couldn't keep their picture",
  sceneSave: "Couldn't save a scene",
  sceneLoad: "Couldn't open a saved scene",
};

let viewerDays = 7;
let viewerSeq = 0;
async function renderViewer() {
  const el = $("#viewer");
  const seq = ++viewerSeq;
  el.innerHTML = `<div class="toolbar">Last <select id="vw-days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === viewerDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="vw-reload">Reload</button><span id="vw-gen"></span></div><p class="dim">Loading…</p>`;
  const wire = () => {
    $("#vw-days").onchange = (e) => ((viewerDays = Number(e.target.value)), renderViewer());
    $("#vw-reload").onclick = renderViewer;
  };
  wire();
  let o;
  try {
    o = await api(`/api/viewer?days=${viewerDays}`);
  } catch (e) {
    if (seq === viewerSeq) el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (seq !== viewerSeq) return;
  $("#vw-gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)${o.capped ? " · only the newest 5,000 reports" : ""}`;
  const perVisit = (n) => (o.visits ? (Math.round((10 * n) / o.visits) / 10).toString() : "–");
  const panels = [`<div class="panel wide"><div class="stats">
    <div class="stat"><b>${fmtInt(o.visits)}</b><span>visits</span></div>
    <div class="stat"><b>${fmtDur(o.secs)}</b><span>open for, median</span></div>
    <div class="stat"><b>${pct(o.uploaders, o.visits)}</b><span>uploaded their own picture (${fmtInt(o.uploads)} files)</span></div>
    <div class="stat"><b>${fmtInt(o.crashCount)}</b><span>crashes</span></div>
    ${Object.entries(o.devices).sort((a, b) => b[1] - a[1]).map(([d, n]) => `<div class="stat"><b>${pct(n, o.visits)}</b><span>${esc(d)}</span></div>`).join("")}
  </div><p class="dim">One visit = one character viewer page, reported when it's hidden or closed. A crash sends its own report at once, counted under crashes, not visits. Localhost isn't counted.</p></div>`];
  panels.push(`<div class="panel"><h2>Backgrounds picked</h2><table><tr><th>Kind</th><th class="num">Picks</th><th class="num">Per visit</th><th class="num">Visits</th></tr>${Object.entries(BG_NAMES)
    .map(([k, name]) => {
      const b = o.bg[k] ?? { picks: 0, visits: 0 };
      return `<tr><td>${name}</td><td class="num">${fmtInt(b.picks)}</td><td class="num">${perVisit(b.picks)}</td><td class="num">${pct(b.visits, o.visits)}</td></tr>`;
    })
    .join("")}</table><p class="dim">Changes the viewer made. Visits: the share that picked that kind at least once.</p></div>`);
  panels.push(`<div class="panel"><h2>What failed</h2><table><tr><th></th><th class="num">Times</th><th class="num">Visits hit</th></tr>${Object.entries(FAIL_NAMES)
    .map(([k, name]) => {
      const f = o.fails[k] ?? { count: 0, visits: 0 };
      return `<tr><td${f.count ? ' class="sev-WARNING"' : ""}>${name}</td><td class="num">${fmtInt(f.count)}</td><td class="num">${pct(f.visits, o.visits)}</td></tr>`;
    })
    .join("")}</table></div>`);
  panels.push(`<div class="panel"><h2>Opened from</h2>${rankTable(o.sites, { empty: "No visits." })}</div>`);
  panels.push(`<div class="panel wide"><h2>Latest crashes</h2>${o.crashes.length ? `<table><tr><th>When</th><th>Message</th><th>Device</th><th class="num">Open for</th></tr>${o.crashes
    .map((c) => `<tr><td class="dim" style="white-space:nowrap">${fmtTime(c.t)}</td><td>${esc(c.message)}</td><td>${esc(c.device ?? "")}</td><td class="num">${fmtDur(c.secs)}</td></tr>`)
    .join("")}</table>` : `<p class="dim">None in this window.</p>`}</div>`);
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  wire();
}

// ---- Events ----

async function renderEvents() {
  const el = $("#events");
  const sev = el.dataset.sev || "WARNING";
  const hours = el.dataset.hours || "72";
  el.innerHTML = `<div class="toolbar">
    <select id="ev-sev">${["WARNING", "ERROR", "INFO"].map((s) => `<option value="${s}" ${s === sev ? "selected" : ""}>${s === "INFO" ? "everything" : `${s} and up`}</option>`).join("")}</select>
    in the last <select id="ev-hours">${[24, 72, 168, 720].map((h) => `<option value="${h}" ${String(h) === hours ? "selected" : ""}>${h < 168 ? `${h} h` : `${h / 24} days`}</option>`).join("")}</select>
    <button id="ev-reload">Reload</button></div><p class="dim">Loading…</p>`;
  $("#ev-sev").onchange = (e) => ((el.dataset.sev = e.target.value), renderEvents());
  $("#ev-hours").onchange = (e) => ((el.dataset.hours = e.target.value), renderEvents());
  $("#ev-reload").onclick = renderEvents;
  let data;
  try {
    data = await api(`/api/events?severity=${sev}&hours=${hours}`);
  } catch (e) {
    el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const rows = data.events.map((ev) => {
    const { timestamp, severity, trace, message, ...rest } = ev;
    return `<tr><td class="dim" style="white-space:nowrap">${fmtTime(timestamp)}</td><td class="sev-${esc(severity)}">${esc(severity)}</td>
      <td><details><summary>${esc(message || ev.event)}</summary><pre>${esc(JSON.stringify(rest, null, 2))}</pre></details></td></tr>`;
  });
  el.querySelector("p").outerHTML = rows.length
    ? `<table><tr><th>When</th><th>Severity</th><th>What</th></tr>${rows.join("")}</table>`
    : `<p class="dim">Nothing in this window.</p>`;
}

// ---- Feedback: the beta's in-app reports (docs/beta.md) ----

const REPO = "coolguy5530/hasu-web-reader";
/** Reports carry what a page sent: link only http(s) addresses (the CSP blocks javascript: too). */
const linkOrText = (u) => (/^https?:\/\//i.test(u || "") ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>` : esc(u));

/*
 * What a public issue mustn't carry, as the beta's own filing scrubs it (services/beta/feedbackIssue.mjs: keep the
 * two alike): invite tokens and signed links' queries out of URLs, and the tester's words mentioning nobody (`@name`)
 * and linking no issue (`#N`).
 */
const SECRET_PARAM = /^(invite|token|key|keyname|sig|signature|expires|urlprefix|x-goog-.*)$/i;
function scrubUrl(u) {
  try {
    const url = new URL(u);
    for (const k of [...url.searchParams.keys()]) if (SECRET_PARAM.test(k)) url.searchParams.delete(k);
    return url.toString();
  } catch {
    return "";
  }
}
const scrubError = (line) =>
  String(line)
    .replace(/(https?:\/\/[^\s?#"'()<>]+)\?[^\s"'()<>]*/g, "$1?…")
    .replace(/\b(Signature|X-Goog-Signature|X-Goog-Credential|URLPrefix|Expires|KeyName|token|invite)=[^&\s"']*/gi, "$1=…");
const inert = (text) => String(text).replace(/([@#])(?=[\w-])/g, "$1\u200b");

/** A prefilled "new issue" link. No tester name: the repo is public; the report on this site has it. */
function issueLink(r) {
  const c = r.context || {};
  const v = c.viewport || {};
  const title = `Beta: ${inert((r.text || "screenshot").split("\n")[0].slice(0, 70))}`;
  const body = [
    inert(r.text || "(no text)"),
    "",
    `**Page:** ${scrubUrl(c.url || "") || "?"}`,
    `**Device:** ${c.ua || "?"} · ${v.w ?? "?"}×${v.h ?? "?"}, dpr ${v.dpr ?? "?"}${c.net ? ` · ${c.net}` : ""}`,
    `**Build:** beta ${c.build || "?"}`,
    ...(c.errors?.length ? ["", "**Recent errors:**", "````", ...c.errors.slice(-8).map((e) => inert(scrubError(e).replace(/`{4,}/g, "```"))), "````"] : []),
    "",
    `From beta feedback report \`${r.id}\` (${r.screenshot ? "with a screenshot, " : ""}on the admin site's Feedback tab).`,
  ].join("\n").slice(0, 6000);
  return `https://github.com/${REPO}/issues/new?${new URLSearchParams({ title, body, labels: "beta-feedback" })}`;
}

async function renderFeedback() {
  const el = $("#feedback");
  const show = el.dataset.show || "open";
  el.innerHTML = `<div class="toolbar">
    <select id="fb-show">${[["open", "not resolved"], ["blockers", "open blockers"], ["all", "everything"]].map(([v, l]) => `<option value="${v}" ${v === show ? "selected" : ""}>${l}</option>`).join("")}</select>
    <button id="fb-reload">Reload</button><span id="fb-sum"></span></div><p class="dim">Loading…</p>`;
  $("#fb-show").onchange = (e) => ((el.dataset.show = e.target.value), renderFeedback());
  $("#fb-reload").onclick = renderFeedback;
  let data;
  try {
    data = await api("/api/beta/feedback");
  } catch (e) {
    el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const blockers = data.reports.filter((r) => r.blocker && !r.resolved).length;
  const n = data.total ?? data.reports.length;
  const shown = data.reports.length < n ? ` (the newest ${data.reports.length.toLocaleString()} shown and counted)` : "";
  $("#fb-sum").textContent = `${n} report${n === 1 ? "" : "s"} · ${blockers} open blocker${blockers === 1 ? "" : "s"}${shown}`;
  const list = data.reports.filter((r) => (show === "all" ? true : show === "blockers" ? r.blocker && !r.resolved : !r.resolved));
  if (!list.length) {
    el.querySelector("p").outerHTML = `<p class="dim">Nothing here.</p>`;
    return;
  }
  el.querySelector("p").outerHTML = `<div class="reports">${list
    .map((r) => {
      const c = r.context || {};
      const v = c.viewport || {};
      return `<div class="panel report${r.blocker && !r.resolved ? " blocker" : ""}" data-id="${esc(r.id)}">
        <div class="dim">${fmtTime(r.createdAt)} · ${esc(r.tester || r.email)}${r.resolved ? " · resolved" : ""}</div>
        <p class="text">${esc(r.text) || '<span class="dim">(no text)</span>'}</p>
        ${r.screenshot ? `<a href="/api/beta/feedback/${esc(r.id)}.jpg" target="_blank" rel="noopener"><img class="shot" src="/api/beta/feedback/${esc(r.id)}.jpg" alt="screenshot" loading="lazy"></a>` : ""}
        <div class="dim small">${c.url ? `${linkOrText(c.url)}<br>` : ""}${esc(c.ua)} · ${v.w ?? "?"}×${v.h ?? "?"} @${v.dpr ?? "?"}x${c.net ? ` · ${esc(c.net)}` : ""} · beta ${esc(c.build || "?")}</div>
        ${c.errors?.length ? `<details><summary>${c.errors.length} recent error${c.errors.length === 1 ? "" : "s"}</summary><pre>${esc(c.errors.join("\n"))}</pre></details>` : ""}
        <div class="actions">
          <label><input type="checkbox" data-field="blocker" ${r.blocker ? "checked" : ""}> blocker</label>
          <label><input type="checkbox" data-field="resolved" ${r.resolved ? "checked" : ""}> resolved</label>
          ${r.issueUrl ? linkOrText(r.issueUrl) : `<a href="${esc(issueLink(r))}" target="_blank" rel="noopener">Make issue</a>
            <input type="url" placeholder="paste the issue's URL" data-field="issueUrl"><button data-save>Save</button>`}
        </div></div>`;
    })
    .join("")}</div>`;
  for (const card of el.querySelectorAll(".report")) {
    const save = async (patch) => {
      try {
        await api(`/api/beta/feedback/${card.dataset.id}`, { method: "POST", body: patch });
        renderFeedback();
      } catch (e) {
        alert(e.message);
      }
    };
    for (const box of card.querySelectorAll("input[type=checkbox]")) box.onchange = () => save({ [box.dataset.field]: box.checked });
    const btn = card.querySelector("[data-save]");
    if (btn) btn.onclick = () => save({ issueUrl: card.querySelector("[data-field=issueUrl]").value.trim() });
  }
}

// ---- Testers: who's let in to the beta, each by their own invite link ----

/** A tester's invite link: the site's root, or the page pasted in `page` (any beta address), plus their token. */
function inviteLink(siteUrl, token, page) {
  // the path is set on the site's URL, never parsed against it: a pasted "//host/..." path must stay on the site
  const u = new URL(siteUrl);
  try {
    const p = new URL(page);
    [u.pathname, u.search, u.hash] = [p.pathname, p.search, p.hash];
  } catch {
    u.pathname = "/";
  }
  u.searchParams.set("invite", token);
  return u.href;
}

async function renderTesters() {
  const el = $("#testers");
  const page = el.dataset.page || "";
  el.innerHTML = `<form id="ts-add" class="toolbar"><input required maxlength="40" placeholder="Name" autocomplete="off"><button>Add</button></form>
    <div class="toolbar"><input id="ts-page" type="url" placeholder="Page to open (optional): paste a beta link" value="${esc(page)}" autocomplete="off"></div>
    <p class="dim">Loading…</p>`;
  $("#ts-page").oninput = (e) => (el.dataset.page = e.target.value.trim());
  const edit = async (body) => {
    try {
      await api("/api/beta/testers", { method: "POST", body });
      renderTesters();
    } catch (e) {
      alert(e.message);
    }
  };
  $("#ts-add").onsubmit = (e) => {
    e.preventDefault();
    edit({ add: e.target.querySelector("input").value });
  };
  let data;
  try {
    data = await api("/api/beta/testers");
  } catch (e) {
    el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (!data.siteUrl) {
    el.querySelector("p").outerHTML = `<p class="error">BETA_SITE_URL isn't set on this service.</p>`;
    return;
  }
  el.querySelector("p").outerHTML = `<div class="panel">${
    data.testers.length
      ? `<table>${data.testers
          .map(
            (t) => `<tr><td>${esc(t.name)}</td><td class="dim">added ${fmtTime(t.added)}</td>
              <td class="num"><button data-copy="${esc(t.id)}">Copy link</button> <button data-remove="${esc(t.id)}">Remove</button></td></tr>`
          )
          .join("")}</table>`
      : `<p class="dim">No testers yet.</p>`
  }<p class="dim">Send each person their own link. Opening it lets that browser in for 90 days. Removing someone ends their access within a few minutes; if a link gets passed around, remove them and add them again for a new one.</p></div>`;
  const byId = new Map(data.testers.map((t) => [t.id, t]));
  for (const b of el.querySelectorAll("[data-copy]")) {
    b.onclick = async () => {
      const link = inviteLink(data.siteUrl, byId.get(b.dataset.copy).token, $("#ts-page").value.trim());
      try {
        await navigator.clipboard.writeText(link);
        b.textContent = "Copied";
        setTimeout(() => (b.textContent = "Copy link"), 1500);
      } catch {
        prompt("Copy this link:", link);
      }
    };
  }
  for (const b of el.querySelectorAll("[data-remove]")) {
    b.onclick = () => confirm(`Remove ${byId.get(b.dataset.remove).name}? Their link stops working.`) && edit({ remove: b.dataset.remove });
  }
}

// ---- Grand Prix: the Live Grand Prix's boards (docs/grand-prix.md), and who's left off the rankings ----

async function renderGrandPrix() {
  const el = $("#grandprix");
  el.innerHTML = `<div id="gp-schedule"></div><div id="gp-boards"><p class="dim">Loading…</p></div>`;
  drawGpSchedule($("#gp-schedule"));
  let data;
  try {
    data = await api("/api/gp");
  } catch (e) {
    $("#gp-boards").innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  drawGrandPrix($("#gp-boards"), data);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** a game day's start (04:00 JST, 19:00 UTC the day before) at or after a moment */
const nextDayStart = (t) => Math.ceil((t - 19 * HOUR) / DAY) * DAY + 19 * HOUR;
const jst = (t) => new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) + " JST";

/** A test event's clock moves (docs/grand-prix.md). Each reads the schedule again when pressed, so a move counts from where its clock is
 *  then: `c` is { off, now: its time, real: the service's real time, times } */
const GP_MOVES = [
  ["−1 day", (c) => c.off - DAY],
  ["+1 hour", (c) => c.off + HOUR],
  ["+1 day", (c) => c.off + DAY],
  // (already in those 2 minutes: the next day's)
  ["2 min before the next 04:00", (c) => nextDayStart(c.now + 2 * 60_000 + 1000) - 2 * 60_000 - c.real],
  ["Last day", (c) => c.times[1] - 12 * HOUR - c.real],
  ["Its results", (c) => c.times[1] + 60_000 - c.real],
  ["Real time", () => 0],
];
const gpDays = (days) => (days.length ? `${days[0]} – ${days.at(-1)} (${days.length} days)` : "");
const gpStatus = (x) => (x.status === "open" ? `day ${x.days.indexOf(x.today) + 1} of ${x.days.length}` : x.status);

/** The test events (schedule, clocks, on or off the banner) and the anniversaries the beta runs */
async function drawGpSchedule(el) {
  el.innerHTML = `<p class="dim">Loading the schedule…</p>`;
  let got;
  try {
    got = await api("/api/gp/schedule");
  } catch (e) {
    el.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const sch = got.schedule;
  if (!sch) {
    el.innerHTML = `<p class="error">The Grand Prix service didn't answer (GP_URL).</p>`;
    return;
  }
  const names = new Map(sch.grandPrix.map((g) => [g.id, g]));
  const terms = [...new Set(sch.grandPrix.map((g) => g.term))].sort((a, b) => b - a);
  const today = new Date(Date.now() + 5 * HOUR).toISOString().slice(0, 10);
  const row = (x) => `<tr${x.off ? ` class="dim"` : ""}><td>${esc(x.key)}${x.key === sch.shown ? " <b>(on the banner)</b>" : ""}<br><span class="dim">${esc(x.name)}</span></td>
    <td>${esc(gpDays(x.days))}</td><td>${esc(gpStatus(x))}${x.off ? " (off)" : ""}<br><span class="dim">its time ${jst(x.now)}${x.offsetMs ? `, moved ${x.offsetMs > 0 ? "ahead" : "back"} ${(Math.abs(x.offsetMs) / HOUR).toFixed(1)} h` : ""}</span></td>
    <td>${GP_MOVES.map(([label], i) => `<button data-key="${esc(x.key)}" data-move="${i}">${esc(label)}</button>`).join(" ")}
      <button data-key="${esc(x.key)}" data-off="${x.off ? "" : "1"}">${x.off ? "Put back on the banner" : "Take off the banner"}</button>
      <button data-key="${esc(x.key)}" data-delete="1">Delete</button></td></tr>`;
  el.innerHTML = `<div class="panel"><h2>Test events</h2>
    <form id="gp-add" class="toolbar"><select required>${terms.map((t) => `<optgroup label="${t}期">${sch.grandPrix.filter((g) => g.term === t).map((g) => `<option value="${g.id}">${esc(g.name)} (ran ${esc(g.ran[0].slice(0, 10))})</option>`).join("")}</optgroup>`).join("")}</select>
      <input type="date" required value="${today}" title="Its first day (JST)"><button>Schedule</button></form>
    ${sch.tests.length ? `<table><tr><th>Event</th><th>Days</th><th>Status</th><th></th></tr>${sch.tests.map(row).join("")}</table>` : `<p class="dim">No test events.</p>`}
    <p class="dim">A test event runs a Grand Prix early, from the first day you pick, on its own clock, with its own scores (its key). The newest one that's up shows on the beta's banner; a real Grand Prix always comes first. Changes show within 15 seconds. Runs already started keep their day.</p></div>
    <div class="panel"><h2>Anniversaries</h2><table><tr><th>Grand Prix</th><th>Days</th><th>Status</th></tr>${sch.anniversaries.map((x) => `<tr><td>${esc(x.key)}${x.key === sch.shown ? " <b>(on the banner)</b>" : ""}<br><span class="dim">${esc(x.name)}</span></td><td>${esc(gpDays(x.days))}</td><td>${esc(gpStatus(x))}</td></tr>`).join("")}</table>
    <p class="dim">Each Grand Prix of the year's term on its own days (2027 103期, 2028 104期, 2029 105期).</p></div>`;
  const post = async (body) => {
    for (const x of el.querySelectorAll("button")) x.disabled = true;
    try {
      await api("/api/gp/events", { method: "POST", body });
      el.querySelector("p, table")?.insertAdjacentHTML("beforebegin", `<p class="dim">Saved. The service picks it up within 15 seconds…</p>`);
      setTimeout(() => drawGpSchedule(el), 16_000);
    } catch (e) {
      alert(e.message);
      drawGpSchedule(el);
    }
  };
  $("#gp-add").onsubmit = (e) => {
    e.preventDefault();
    const [sel, date] = e.target.querySelectorAll("select, input");
    post({ action: "add", gp: Number(sel.value), first: date.value });
  };
  for (const b of el.querySelectorAll("[data-key]")) {
    b.onclick = async () => {
      const key = b.dataset.key;
      if (b.dataset.delete) return confirm(`Delete ${key}? Its scores stay in the bucket under its key.`) && post({ action: "delete", key });
      if (b.dataset.off !== undefined) return post({ action: "off", key, off: !!b.dataset.off });
      // a clock move, from where its clock is now
      try {
        const fresh = (await api("/api/gp/schedule")).schedule;
        const x = fresh?.tests.find((t) => t.key === key);
        if (!x) throw new Error("That test event is gone.");
        const real = x.now - (x.offsetMs || 0);
        post({ action: "clock", key, offsetMs: Math.round(GP_MOVES[Number(b.dataset.move)][1]({ off: x.offsetMs || 0, now: x.now, real, times: x.times })) });
      } catch (e) {
        alert(e.message);
      }
    };
  }
}

// ---- Stage: School Idol Stage's runs (the signer's stage-report events) ----

const STAGE_OUTCOME_NAMES = {
  "load-failed": "Didn't load",
  "left-loading": "Left while loading",
  "not-started": "Loaded, never started",
  playing: "Hidden mid-live, not heard from again",
  left: "Left mid-live (Back or closed)",
  retired: "Quit from the menu",
  restarted: "Started over",
  cleared: "Cleared",
  missed: "Finished under the first target",
  reloaded: "Reloaded",
  killed: "Killed, on screen",
  "killed-hidden": "Killed, in the background",
  discarded: "Tab discarded",
};

let stageDays = 7;
let stageSeq = 0;
async function renderStage() {
  const el = $("#stage");
  const seq = ++stageSeq;
  el.innerHTML = `<div class="toolbar">Last <select id="st-days">${[1, 3, 7, 14, 30].map((d) => `<option ${d === stageDays ? "selected" : ""}>${d}</option>`).join("")}</select> days <button id="st-reload">Reload</button><span id="st-gen"></span></div><p class="dim">Loading…</p>`;
  const wire = () => {
    $("#st-days").onchange = (e) => ((stageDays = Number(e.target.value)), renderStage());
    $("#st-reload").onclick = renderStage;
  };
  wire();
  let o;
  try {
    o = await api(`/api/stage?days=${stageDays}`);
  } catch (e) {
    if (seq === stageSeq) el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (seq !== stageSeq) return;
  $("#st-gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)${o.capped ? " · only the newest 5,000 reports" : ""}`;
  const ms = (v) => (v == null ? "–" : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`);
  const share = (v) => (v == null ? "–" : `${(v * 100).toFixed(1)}%`);
  const panels = [`<div class="panel wide"><div class="stats">
    <div class="stat"><b>${fmtInt(o.runs)}</b><span>runs</span></div>
    <div class="stat"><b>${fmtInt(o.started)}</b><span>started</span></div>
    <div class="stat"><b>${pct(o.outcomes.cleared, o.outcomes.cleared + o.outcomes.missed)}</b><span>of finished ones cleared</span></div>
    <div class="stat"><b>${ms(o.loadP50)}</b><span>load, median (p95 ${ms(o.loadP95)})</span></div>
    <div class="stat"><b>${fmtInt(o.failed)}</b><span>didn't load or killed</span></div>
    <div class="stat"><b>${fmtInt(o.troubled)}</b><span>with a script error or lost WebGL</span></div>
  </div><p class="dim">One run = one Play (or Start over) to how it ended: each run's last report counts. Load: Play to the Start button. Localhost isn't counted.</p></div>`];
  panels.push(`<div class="panel"><h2>How runs ended</h2><table>${Object.entries(STAGE_OUTCOME_NAMES)
    .map(([k, name]) => `<tr><td${o.failedOutcomes.includes(k) && o.outcomes[k] ? ' class="sev-WARNING"' : ""}>${name}</td><td class="num">${fmtInt(o.outcomes[k] ?? 0)}</td><td class="num">${pct(o.outcomes[k] ?? 0, o.runs)}</td></tr>`)
    .join("")}</table></div>`);
  panels.push(`<div class="panel"><h2>Opened from</h2>${rankTable(o.sites, { empty: "No runs." })}</div>`);
  const devs = Object.entries(o.devices).sort((a, b) => b[1].runs - a[1].runs);
  panels.push(`<div class="panel wide"><h2>By device</h2>${devs.length ? `<table><tr><th>Device</th><th class="num">Runs</th><th class="num">Started</th><th class="num">Cleared</th><th class="num">Load p50</th><th class="num">p95</th><th class="num">fps, median</th><th class="num">Slow frames, median</th><th class="num">Runs with a frame over 250 ms</th><th class="num">Reloaded</th><th class="num">Killed</th></tr>${devs
    .map(([d, v]) => `<tr><td>${esc(d)}</td><td class="num">${fmtInt(v.runs)}</td><td class="num">${fmtInt(v.started)}</td><td class="num">${fmtInt(v.cleared)}</td><td class="num">${ms(v.loadP50)}</td><td class="num">${ms(v.loadP95)}</td><td class="num">${v.fps == null ? "–" : v.fps.toFixed(0)}</td><td class="num">${share(v.slow)}</td><td class="num">${pct(v.long, v.timed)}</td><td class="num">${fmtInt(v.reloaded)}</td><td class="num">${fmtInt(v.killed)}</td></tr>`)
    .join("")}</table><p class="dim">Frames while the live plays, over runs played 10 s or more. Slow: a frame over 50 ms (under 20 fps).</p>` : `<p class="dim">No runs in this window.</p>`}</div>`);
  const ranked = (rows, label, extra = () => "") => rows.length
    ? `<table><tr><th>${label}</th><th class="num">Started</th><th class="num">Cleared</th><th class="num">Missed</th></tr>${rows.map((r) => `<tr><td>${esc(r.id)}${extra(r)}</td><td class="num">${fmtInt(r.runs)}</td><td class="num">${fmtInt(r.cleared)}</td><td class="num">${fmtInt(r.missed)}</td></tr>`).join("")}</table>`
    : `<p class="dim">None.</p>`;
  panels.push(`<div class="panel"><h2>Stages</h2>${ranked(o.stages, "Stage", (r) => (r.mode ? ` <span class="dim">${esc(r.mode)}</span>` : ""))}</div>`);
  panels.push(`<div class="panel"><h2>Songs</h2>${ranked(o.songs, "Song")}</div>`);
  panels.push(`<div class="panel"><h2>Cards in decks</h2>${o.cards.length ? `<table><tr><th>Card</th><th class="num">Runs</th></tr>${o.cards.map((c) => `<tr><td>${esc(c.id)}</td><td class="num">${fmtInt(c.runs)}</td></tr>`).join("")}</table>` : `<p class="dim">None.</p>`}<p class="dim">The game's ids (masterdata), as public/data/idol-stage/ has them.</p></div>`);
  panels.push(`<div class="panel wide"><h2>Latest failures</h2>${o.failures.length ? `<table><tr><th>When</th><th>What</th><th>Message</th><th>Stage · song</th><th class="num">At</th><th>Device</th></tr>${o.failures
    .map((f) => `<tr><td class="dim" style="white-space:nowrap">${fmtTime(f.t)}</td><td>${esc(STAGE_OUTCOME_NAMES[f.outcome] ?? f.outcome)}${f.step ? ` (${esc(f.step)})` : ""}${f.phase && f.phase !== "live" && f.outcome !== "load-failed" ? ` (while ${f.phase === "ready" ? "at Start" : "loading"})` : ""}${f.glLost ? ", WebGL context lost" : ""}${f.errors ? `, ${fmtInt(f.errors)} script error${f.errors > 1 ? "s" : ""}` : ""}</td><td>${esc(f.error ?? "")}</td><td>${esc([f.stage, f.song].filter((v) => v != null).join(" · "))}</td><td class="num">${f.at == null ? "–" : `${f.at} s`}</td><td>${esc([f.device, f.os, f.browser].filter(Boolean).join(" · "))}</td></tr>`)
    .join("")}</table>` : `<p class="dim">None in this window.</p>`}</div>`);
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  wire();
}

// ---- Karaoke: viewers' fixes to the Fes×LIVE lyrics (docs/live-viewer.md, "Fixes from viewers") ----

const fmtAt = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  const hms = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return hms[0] ? `${hms[0]}:${String(hms[1]).padStart(2, "0")}:${String(hms[2]).padStart(2, "0")}` : `${hms[1]}:${String(hms[2]).padStart(2, "0")}`;
};
const singersText = (c, names) => (c.length ? c.map((id) => names?.[id] || `#${id}`).join(", ") : "Everyone");
/** The change a report asks for (or the reviewer's `final`), in words. */
function fixText(r, change = r.final ?? r) {
  if (r.kind === "singers") return `Sung by ${esc(singersText(change.c, r.names))}`;
  const d = change.to - r.line.t0;
  return `${Math.abs(d).toFixed(2)} s ${d < 0 ? "earlier" : "later"} <span class="dim">(starts ${change.to.toFixed(2)})</span>`;
}
/** The site's choreo viewer a few seconds before the line, with `fix` applied (src/live/karaokeFix.ts's kfix). */
function previewLink(base, r, fix) {
  const u = new URL("live.html", base.replace(/\/?$/, "/"));
  u.searchParams.set("live", r.live);
  u.searchParams.set("t", String(Math.max(0, Math.floor(r.line.s - 3))));
  if (fix) u.searchParams.set("kfix", `${r.line.s.toFixed(2)}:${r.kind === "time" ? `t${fix.to.toFixed(2)}` : `c${fix.c.join(".")}`}`);
  return u.href;
}
const lineKey = (r) => `${r.live}|${r.songId}@${r.songStart}|${r.line?.n}|${r.line?.text}`;

async function renderKaraoke() {
  const el = $("#karaoke");
  const show = el.dataset.show || "new";
  el.innerHTML = `<div class="toolbar">
    <select id="kf-show">${[["new", "to review"], ["accepted", "accepted, not applied yet"], ["all", "everything"]].map(([v, l]) => `<option value="${v}" ${v === show ? "selected" : ""}>${l}</option>`).join("")}</select>
    <button id="kf-reload">Reload</button><span id="kf-sum"></span></div><p class="dim">Loading…</p>`;
  $("#kf-show").onchange = (e) => ((el.dataset.show = e.target.value), renderKaraoke());
  $("#kf-reload").onclick = renderKaraoke;
  let data;
  try {
    data = await api("/api/fixes");
  } catch (e) {
    el.querySelector("p").outerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const count = (st) => data.reports.filter((r) => r.status === st).length;
  $("#kf-sum").textContent = `${data.total} report${data.total === 1 ? "" : "s"} · ${count("new")} to review · ${count("accepted")} accepted, not applied`;
  const groups = new Map();
  for (const r of data.reports) {
    const k = lineKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const shown = [...groups.values()].filter((g) => show === "all" || g.some((r) => r.status === show));
  if (!shown.length) {
    el.querySelector("p").outerHTML = `<p class="dim">Nothing here.</p>`;
    return;
  }
  const base = data.previewUrl;
  el.querySelector("p").outerHTML = `<div class="reports">${shown
    .map((g) => {
      const r0 = g[0]; // the newest: its line is the file's latest
      return `<div class="panel fix-group">
        <div class="dim">${esc(r0.live)} · ${esc(r0.title)} · ${fmtAt(r0.line.s)}${base ? ` · <a href="${esc(previewLink(base, r0, null))}" target="_blank" rel="noopener">Play as it is</a>` : ""}</div>
        <p class="lyric">${esc(r0.line.text)}</p>
        <div class="dim small">Sung by ${esc(singersText(r0.line.c, r0.names))} · starts ${r0.line.t0.toFixed(2)}</div>
        <table>${g
          .map((r) => `<tr class="fix" data-id="${esc(r.id)}">
            <td class="dim">${fmtTime(r.createdAt)}<br>${esc([r.device, r.os].filter(Boolean).join(" · "))}${r.build ? ` · ${esc(r.build)}` : ""}</td>
            <td>${fixText(r, r)}${r.final && r.kind === "time" && r.final.to !== r.to ? `<br>accepted as ${fixText(r)}` : ""}${r.note ? `<p class="text">“${esc(r.note)}”</p>` : ""}</td>
            <td class="status-${esc(r.status)}">${esc(r.status)}${r.reviewedBy ? `<br><span class="dim small">${esc(r.reviewedBy)}</span>` : ""}</td>
            <td class="num">${base ? `<a href="${esc(previewLink(base, r, r.final ?? r))}" target="_blank" rel="noopener">Preview</a> ` : ""}${
              r.status === "new"
                ? `${r.kind === "time" ? `<input type="number" step="0.05" value="${r.to.toFixed(2)}" data-to title="When the line's first mora starts (s)"> ` : ""}<button data-act="accept">Accept</button> <button data-act="reject">Reject</button>`
                : r.status === "applied" ? "" : `<button data-act="reopen">Reopen</button>`
            }</td></tr>`)
          .join("")}</table></div>`;
    })
    .join("")}</div>`;
  for (const row of el.querySelectorAll("tr.fix")) {
    for (const b of row.querySelectorAll("[data-act]")) {
      b.onclick = async () => {
        const to = row.querySelector("[data-to]");
        try {
          // the line's other reports, for the server to merge (accept) or put back to review (reopen)
          const group = [...row.closest(".fix-group").querySelectorAll("tr.fix")].map((r) => r.dataset.id);
          await api(`/api/fixes/${row.dataset.id}`, { method: "POST", body: { action: b.dataset.act, group, ...(to ? { to: Number(to.value) } : {}) } });
          renderKaraoke();
        } catch (e) {
          alert(e.message);
        }
      };
    }
  }
}

// ---- sign-in and tabs ----

const RENDER = { overview: renderOverview, loads: renderLoads, reading: renderReading, gacha: renderGacha, viewer: renderViewer, stage: renderStage, events: renderEvents, feedback: renderFeedback, testers: renderTesters, grandprix: renderGrandPrix, karaoke: renderKaraoke };
const loaded = new Set();
function showTab(tab) {
  for (const b of document.querySelectorAll("nav button")) b.classList.toggle("on", b.dataset.tab === tab);
  for (const t of Object.keys(RENDER)) $(`#${t}`).hidden = t !== tab;
  if (!loaded.has(tab)) loaded.add(tab), RENDER[tab]();
  history.replaceState(null, "", `#${tab}`);
}
for (const b of document.querySelectorAll("nav button")) b.onclick = () => showTab(b.dataset.tab);

function showSignIn(error = "") {
  $("nav").hidden = true;
  $("#who").innerHTML = "";
  for (const t of Object.keys(RENDER)) $(`#${t}`).hidden = true;
  loaded.clear();
  $("#signin").hidden = false;
  $("#signin-error").textContent = error;
  const { clientId, devLogin } = document.body.dataset;
  if (devLogin) {
    $("#gsi").innerHTML = `<button id="dev">Dev sign-in (localhost only)</button>`;
    $("#dev").onclick = () => signIn("/auth/dev", {});
    return;
  }
  if (!clientId) {
    $("#gsi").innerHTML = `<p class="error">GOOGLE_CLIENT_ID isn't set on the service.</p>`;
    return;
  }
  const start = () => {
    google.accounts.id.initialize({ client_id: clientId, callback: (r) => signIn("/auth/google", { credential: r.credential }), auto_select: true });
    google.accounts.id.renderButton($("#gsi"), { theme: "filled_black", size: "large", text: "signin_with" });
    google.accounts.id.prompt();
  };
  if (window.google?.accounts?.id) start();
  else window.addEventListener("load", start, { once: true });
}

async function signIn(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return showSignIn(data.error || `HTTP ${res.status}`);
  start();
}

async function start() {
  let me;
  try {
    me = await api("/api/me");
  } catch {
    return; // api() showed the sign-in
  }
  $("#signin").hidden = true;
  $("nav").hidden = false;
  $("#who").innerHTML = `<span>${esc(me.email)}</span><button id="out">Sign out</button>`;
  $("#out").onclick = async () => {
    window.google?.accounts?.id?.disableAutoSelect();
    await fetch("/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    showSignIn();
  };
  const tab = location.hash.slice(1);
  showTab(RENDER[tab] ? tab : "overview");
}

start();

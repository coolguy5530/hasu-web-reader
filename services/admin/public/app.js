// The admin page: sign in, then Overview, Loads and Events tabs fed by the server's /api routes (server.mjs).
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
    <div class="stat"><b>${fmtBytes(assetsBytes)}</b><span>asset bucket size</span></div>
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
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  drawCharts(el);
  $("#days").onchange = (e) => ((overviewDays = Number(e.target.value)), renderOverview());
  $("#reload").onclick = renderOverview;
}

// ---- Loads ----

const fmtSec = (ms) => (ms == null ? "–" : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : "–");
const PAGE_NAMES = { story: ["Story reader", "line", "part"], live: ["Choreo viewer", "frame", "live"] };
const KIND_ORDER = ["js", "data", "costume", "motion", "stage", "audio", "video", "image", "other"];

let loadsDays = 7;
let loadsSeq = 0;
async function renderLoads() {
  const el = $("#loads");
  const seq = ++loadsSeq;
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
  $("#ld-gen").textContent = `as of ${fmtTime(o.generatedAt)} (cached 2 min)${o.capped ? " · only the newest 5,000 reports" : ""}`;
  const panels = [];
  for (const [page, [name, first, unit]] of Object.entries(PAGE_NAMES)) {
    const p = o.pages[page];
    if (!p) {
      panels.push(`<div class="panel wide"><h2>${name}</h2><p class="dim">No reports in this window.</p></div>`);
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
      .join("")}</table><p class="dim">Requests started before the first ${first}. Busy: time any of them was downloading. Last done: when the last one arrived. Bytes are the bucket's Content-Length (cache hits included) plus the site's own files; images and audio elements have none.</p></div>`);
    panels.push(`<div class="panel"><h2>Per day</h2>${chart((width) =>
      lineChart(
        [
          { label: "p50", color: "info", points: p.days.filter((d) => d.n).map((d) => [Date.parse(d.day), d.p50 / 1000]) },
          { label: "p95", color: "warn", points: p.days.filter((d) => d.n).map((d) => [Date.parse(d.day), d.p95 / 1000]) },
        ],
        { width, unit: " s" }
      )
    )}</div>`);
    panels.push(`<div class="panel"><h2>Most opened ${unit}s</h2><table><tr><th>${unit}</th><th class="num">Visits</th><th class="num">p50</th><th class="num">p95</th></tr>${p.ids
      .map((r) => `<tr><td>${esc(r.id)}</td><td class="num">${fmtInt(r.n)}</td><td class="num">${fmtSec(r.p50)}</td><td class="num">${fmtSec(r.p95)}</td></tr>`)
      .join("")}</table></div>`);
  }
  el.innerHTML = el.querySelector(".toolbar").outerHTML + `<div class="grid">${panels.join("")}</div>`;
  drawCharts(el);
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

// ---- sign-in and tabs ----

const RENDER = { overview: renderOverview, loads: renderLoads, events: renderEvents };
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

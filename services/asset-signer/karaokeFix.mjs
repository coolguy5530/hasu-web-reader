/**
 * `POST /karaoke-fix` (#113): a viewer's fix to a Fes×LIVE karaoke line, from the choreo viewer's fix sheet
 * (src/live/KaraokeFixSheet.tsx), stored for review in the fixes bucket (../shared/fixStore.mjs; docs/live-viewer.md,
 * "Fixes from viewers"). Anonymous: nothing about the sender is kept. Their IP is used only here, hashed with a
 * per-process salt, for the hourly limit, and never logged.
 *
 * A report names its line by start and text and says what it should be: `kind: "time"` with `to` (when its first
 * mora should start) or `kind: "singers"` with `c` (member ids; [] = the group), plus an optional short note. The line
 * is checked against the live's karaoke.json, and the singers against its index.json members, read from the asset bucket
 * (cached), so the stored report carries the line as it really is: the admin site shows that, not what was sent.
 *
 * Answers 201 { id }, or 400 (malformed), 403 (origin), 404 (no lyrics for that live), 409 (no such line: the lyrics
 * changed since the page loaded), 413, 429 (limits), 503 (no store configured) or 502.
 */
import { createHmac, randomBytes } from "node:crypto";
import { originHost, readCappedBody } from "./loadReport.mjs";

export const KARAOKE_FIX_PATH = "/karaoke-fix";
const MAX_BODY = 2048;
export const NOTE_MAX = 200;
const TEXT_MAX = 200;
const MAX_SHIFT_S = 3;
const MIN_SHIFT_S = 0.05;
const LIVE_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DEVICES = ["phone", "tablet", "desktop"];
const OSES = ["ios", "android", "mac", "windows", "linux", "other"];
const CACHE_MS = 10 * 60_000;
const CACHE_MAX = 32;

const r2 = (v) => Math.round(v * 100) / 100;
const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
const lineText = (l) => l.runs.map((r) => `${r.pre ?? ""}${r.k}${r.post ?? ""}`).join("");
const firstMora = (l) => l.runs.find((r) => r.m?.length)?.m[0].t ?? l.s;

/** The note as stored: control characters out, whitespace runs one space, trimmed; null if too long. */
export function cleanNote(raw) {
  if (raw == null) return "";
  if (typeof raw !== "string") return null;
  const n = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  return n.length <= NOTE_MAX ? n : null;
}

/** The report's fields, checked; a string (the 400's message) if it isn't one. */
export function parseFix(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== 1) return "not a fix";
  const live = typeof raw.live === "string" && LIVE_RE.test(raw.live) ? raw.live : null;
  const s = num(raw.s, 0, 100_000);
  const text = typeof raw.text === "string" && raw.text.length <= TEXT_MAX ? raw.text : null;
  if (!live || s === undefined || text === null) return "which line?";
  const note = cleanNote(raw.note);
  if (note === null) return `the note is over ${NOTE_MAX} characters`;
  const base = {
    live, s, text, note,
    t: num(raw.t, 0, 100_000),
    device: DEVICES.includes(raw.device) ? raw.device : undefined,
    os: OSES.includes(raw.os) ? raw.os : undefined,
    build: typeof raw.build === "string" && /^[0-9a-f]{1,12}$/.test(raw.build) ? raw.build : undefined,
  };
  if (raw.kind === "time") {
    const to = num(raw.to, 0, 100_000);
    return to === undefined ? "when should it start?" : { ...base, kind: "time", to: r2(to) };
  }
  if (raw.kind === "singers") {
    if (!Array.isArray(raw.c) || raw.c.length > 12 || !raw.c.every((id) => Number.isInteger(id) && id > 0 && id < 100_000)) return "who sings it?";
    const c = [...new Set(raw.c)].sort((a, b) => a - b);
    return { ...base, kind: "singers", c };
  }
  return "what's wrong with it?";
}

/** Hourly per-sender and daily overall limits, in memory (per instance). Senders are HMACs of their IP. */
export function createFixLimits({ perHour = 20, perDay = 500, clock = () => Date.now() } = {}) {
  const salt = randomBytes(16);
  const hits = new Map(); // sender -> [ms, ...] within the last hour
  let day = "";
  let today = 0;
  return function allow(ip) {
    const now = clock();
    const d = new Date(now).toISOString().slice(0, 10);
    if (d !== day) (day = d), (today = 0);
    if (today >= perDay) return false;
    const who = createHmac("sha256", salt).update(String(ip || "?")).digest("base64url").slice(0, 16);
    const recent = (hits.get(who) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= perHour) return hits.set(who, recent), false;
    recent.push(now);
    hits.set(who, recent);
    if (hits.size > 50_000) for (const [k, v] of hits) if (now - v.at(-1) >= 3600_000) hits.delete(k);
    today++;
    return true;
  };
}

/**
 * The sender's address: Cloud Run puts the client's in X-Forwarded-For after anything the client sent itself, so the
 * last entry that isn't a private address or one of Google's front ends.
 */
export function clientIp(headers, socketAddr = "") {
  const list = String(headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const internal = (ip) => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|35\.191\.|130\.211\.[0-3]\.|::1$|f[cd]|fe80:)/i.test(ip);
  for (let i = list.length - 1; i >= 0; i--) if (!internal(list[i])) return list[i];
  return list.at(-1) || socketAddr;
}

/**
 * A live's lines by "s|text" and its members, from the asset bucket (`readJson(path)` -> data or null), cached for
 * 10 minutes (an upload of fixes shows up within that).
 */
export function createLiveLines(readJson, { clock = () => Date.now() } = {}) {
  const cache = new Map();
  async function load(live) {
    const [karaoke, index] = await Promise.all([readJson(`live/${live}/karaoke.json`), readJson(`live/${live}/index.json`)]);
    if (!karaoke?.songs || !index) return null;
    const lines = new Map();
    for (const song of karaoke.songs) {
      const sorted = [...song.lines].sort((a, b) => a.s - b.s);
      const seen = new Map();
      for (const l of sorted) {
        const text = lineText(l);
        const n = seen.get(text) ?? 0;
        seen.set(text, n + 1);
        lines.set(`${r2(l.s).toFixed(2)}|${text}`, {
          song, s: l.s, e: l.e, t0: firstMora(l), c: [...(l.c ?? [])].sort((a, b) => a - b), text, n,
          // a mid-line hand-off (runs with their own singers): giving the whole line its own `c` is still a change
          handoff: l.runs.some((r) => r.c),
          // the first mora of the same words sung just before and after (a timing fix mustn't swap them)
          prevSame: null, nextSame: null,
        });
      }
      const byText = new Map();
      for (const l of sorted) {
        const e = lines.get(`${r2(l.s).toFixed(2)}|${lineText(l)}`);
        const prev = byText.get(e.text);
        if (prev) (prev.nextSame = e.t0), (e.prevSame = prev.t0);
        byText.set(e.text, e);
      }
    }
    const names = Object.fromEntries((index.members ?? []).map((m) => [m.characterId, m.name]));
    return { lines, names };
  }
  return async function get(live) {
    const now = clock();
    const hit = cache.get(live);
    if (hit && now < hit.until) return hit.value;
    const value = load(live).catch((e) => {
      cache.delete(live);
      throw e;
    });
    cache.delete(live);
    cache.set(live, { value, until: now + CACHE_MS });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return value;
  };
}

export function createKaraokeFixHandler({
  allowedHosts,
  // pages on these hosts are answered 403 and nothing is stored: a local dev server talks to the real signer (its
  // .env.local), and its test sends mustn't fill the review queue. A local signer (FIXES_LOCAL_DIR) takes them.
  ignoredHosts = ["localhost", "127.0.0.1"],
  liveLines,
  store, // createFixStore(...), or null: the route answers 503
  allow = createFixLimits(),
  log = (entry) => console.log(JSON.stringify(entry)),
  cors = {},
}) {
  const hosts = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const ignored = new Set(ignoredHosts.map((h) => h.toLowerCase()));
  return async function handleFix(req, res) {
    const send = (status, body) => {
      res.writeHead(status, { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const host = originHost(req.headers);
    if (!host || !hosts.has(host)) return send(403, { error: "origin not allowed" });
    const body = await readCappedBody(req, MAX_BODY);
    if (body === "too big") return send(413, { error: "too long" });
    if (!body) return;
    if (ignored.has(host)) return send(403, { error: "fixes from local pages aren't kept" });
    if (!store) return send(503, { error: "fixes aren't being taken right now" });
    let fix;
    try {
      fix = parseFix(JSON.parse(body.toString("utf8")));
    } catch {
      fix = "not JSON";
    }
    if (typeof fix === "string") return send(400, { error: fix });
    if (!allow(clientIp(req.headers, req.socket?.remoteAddress))) return send(429, { error: "too many for now" });

    let live;
    try {
      live = await liveLines(fix.live);
    } catch (e) {
      log({ severity: "ERROR", message: `karaoke-fix: reading ${fix.live} failed: ${e.message}`, event: "karaoke-fix-error" });
      return send(502, { error: "try again later" });
    }
    if (!live) return send(404, { error: "no lyrics for this live" });
    const line = live.lines.get(`${r2(fix.s).toFixed(2)}|${fix.text}`);
    if (!line) return send(409, { error: "the lyrics changed: reload the page" });

    if (fix.kind === "time") {
      const shift = fix.to - line.t0;
      if (Math.abs(shift) < MIN_SHIFT_S) return send(400, { error: "that's where it is now" });
      if (Math.abs(shift) > MAX_SHIFT_S + 1e-9) return send(400, { error: `move it ${MAX_SHIFT_S} s at most` });
      if ((line.prevSame !== null && fix.to <= line.prevSame) || (line.nextSame !== null && fix.to >= line.nextSame)) {
        return send(400, { error: "that's where the same words are sung again" });
      }
    } else {
      if (fix.c.some((id) => !(id in live.names))) return send(400, { error: "not in this live" });
      if (fix.c.join() === line.c.join() && !line.handoff) return send(400, { error: "that's who sings it now" });
    }

    const ids = new Set([...line.c, ...(fix.kind === "singers" ? fix.c : [])]);
    const report = {
      live: fix.live,
      songId: line.song.songId ?? null,
      songStart: Math.round(line.song.start),
      title: line.song.titleEn || line.song.titleJa || "",
      // prevSame / nextSame: where the same words start just before and after, the bounds of a timing fix (the admin's
      // adjusted time is checked against them too)
      line: { s: line.s, e: line.e, t0: line.t0, c: line.c, text: line.text, n: line.n, prevSame: line.prevSame, nextSame: line.nextSame },
      kind: fix.kind,
      ...(fix.kind === "time" ? { to: fix.to } : { c: fix.c }),
      t: fix.t,
      note: fix.note,
      names: Object.fromEntries([...ids].map((id) => [id, live.names[id]])),
      device: fix.device,
      os: fix.os,
      build: fix.build,
    };
    let id;
    try {
      id = await store.add(report);
    } catch (e) {
      log({ severity: "ERROR", message: `karaoke-fix: storing failed: ${e.message}`, event: "karaoke-fix-error" });
      return send(502, { error: "try again later" });
    }
    // no note and nothing about the sender in the log: the report is in the private bucket
    log({ severity: "NOTICE", message: `karaoke-fix ${fix.live} ${report.songId} ${fix.kind}`, event: "karaoke-fix", id, live: fix.live, songId: report.songId, kind: fix.kind, site: host });
    return send(201, { id });
  };
}

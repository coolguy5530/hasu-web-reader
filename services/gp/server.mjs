// hasu-gp: the Live Grand Prix service (docs/grand-prix.md; Cloud Run, project hasu-archive). Players sign in with Discord by the
// authorization code with PKCE (scope identify; claim() below): this swaps the code, checks the token belongs to our application and hands
// back its own signed token, which the page or app sends as a bearer. A counted run starts here (its seed, a play used) and is finished by sending its record
// (src/stage/replay.ts): this builds the live's set itself from the stage, song and deck, replays the record on the page's engine, and
// ranks the LOVE that comes out, never the page's. A rehearsal is sent once it's over, on the page's own seed, for the stages it clears. Rankings follow R5, the days R8, the schedule the anniversaries (src/stage/gp/season.ts).
//
//   GP_LOCAL_DIR=<folder> GP_DEV_SIGNIN=1 node --experimental-strip-types services/gp/server.mjs   (a local run, docs/grand-prix.md)
import http from "node:http";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMetadataAuth } from "../shared/gcp.mjs";
import { isLocal, log, readJsonBody, send } from "../shared/http.mjs";
import { createDirStore, createGcsStore } from "./store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const E = await import(existsSync(join(HERE, "engine.mjs")) ? "./engine.mjs" : "./engine.ts");

export const TOKEN_SECONDS = 30 * 24 * 3600;
/** how long after its start a run may be finished: its song, and time for loading on a slow phone, pauses, a locked phone, the wait
 *  switch holding the song */
const FINISH_GRACE_MS = 3 * 3600_000;
/** a record's most: the longest song (145 s) at the most frames replay.ts allows is 105 KB, and replays in 89 ms (2026-12-27) */
const RUN_MAX_BODY = 512_000;
const STARTS_PER_HOUR = 60;
const SIGNINS_PER_10_MIN = 20;
const RANKING_TOP = 100;
const CACHE_MS = 15_000;
/** what every live is played with (play.ts): no LOVE bonus, the fan levels the Pt. counts instead */
const BONUS = { love: 0, fanLevels: {} };

/** The page's data, as the site serves it (public/data/idol-stage/): the cards, songs, sections, Grand Prix, and charts as asked for */
export function loadData(dir) {
  const json = (name) => JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
  const sections = json("sections");
  const gp = json("grandprix");
  // the Grand Prix's own sections and live stages joined to the library's, as the page does (page/load.ts loadGrandPrix)
  const at = sections.sections.length;
  sections.sections.push(...gp.sections);
  Object.assign(sections.lives, gp.lives);
  for (const g of gp.grandPrix) for (const s of g.series) for (const st of s.stages) st.sections = st.sections.map((i) => i + at);
  const lib = { cards: json("cards"), songs: json("songs"), sections };
  const charts = new Map();
  return {
    lib,
    grandPrix: gp.grandPrix,
    dailyPoints: gp.dailyPoints,
    songs: new Map(lib.songs.map((s) => [s.id, s])),
    cards: new Map(lib.cards.cards.map((c) => [c.id, c])),
    chart(id) {
      if (!charts.has(id)) charts.set(id, readFile(join(dir, "chart", `${id}.json`), "utf8").then(JSON.parse));
      return charts.get(id);
    },
  };
}

const b64 = (s) => Buffer.from(s).toString("base64url");
export function signToken(uid, secret, now) {
  const body = b64(JSON.stringify({ uid, exp: Math.floor(now / 1000) + TOKEN_SECONDS }));
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}
export function readToken(token, secret, now) {
  const [body, mac] = String(token || "").split(".");
  if (!body || !mac || !secret) return null;
  const want = createHmac("sha256", secret).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return t.exp > now / 1000 && typeof t.uid === "string" ? t.uid : null;
  } catch {
    return null;
  }
}

const err = (status, message) => Object.assign(new Error(message), { status, expose: true });
const isInt = (v) => Number.isInteger(v);
/** A deck as the page sends it (library.ts Deck), checked for shape; what's in it is buildSet's, hasDrCard's and notOutYet's to judge */
function cleanDeck(d) {
  if (!d || !isInt(d.term) || !isInt(d.ace) || !Array.isArray(d.slots) || d.slots.length > 16) throw err(400, "bad deck");
  const slots = d.slots.map((s) => (Array.isArray(s) && s.length === 4 && s.every(isInt) ? s : null));
  if (slots.includes(null)) throw err(400, "bad deck");
  return { term: d.term, ace: d.ace, slots };
}

/** A limit of `n` a `ms` per key, counted in memory (one instance: deploy.sh); keys with nothing recent are dropped as it grows */
function limiter(n, ms, clock) {
  const hits = new Map();
  return (key) => {
    const now = clock();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < ms);
    if (recent.length >= n) return false;
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) for (const [k, ts] of hits) if (now - ts[ts.length - 1] >= ms) hits.delete(k);
    return true;
  };
}

/** The caller's address: the last one in X-Forwarded-For that isn't Google's or private (Cloud Run adds the real one at the end; what
 *  comes before it is the caller's to write). A copy of services/asset-signer/karaokeFix.mjs's clientIp, which isn't in this image. */
export function clientIp(headers, socketAddr = "") {
  const list = String(headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  const internal = (ip) => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|35\.191\.|130\.211\.[0-3]\.|::1$|f[cd]|fe80:)/i.test(ip);
  for (let i = list.length - 1; i >= 0; i--) if (!internal(list[i])) return list[i];
  return list.at(-1) || socketAddr;
}

/** one thing at a time for each key (a player's runs and records): the service is one instance */
function serial() {
  const tails = new Map();
  return (key, f) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(f, f);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => tails.get(key) === tail && tails.delete(key));
    return run;
  };
}

/** test events at most, in events.json */
export const TEST_EVENTS_MAX = 10;

/** how long a sign-in's one-time code waits for its claim, and how many may wait at once */
const SIGNIN_WAIT_MS = 10 * 60_000;
const SIGNIN_WAITING_MAX = 1000;
const DISCORD = "https://discord.com/api/v10";

/** `publicUrl`: the service's own address, whose /auth/discord/callback is the redirect URL registered with Discord */
export function createApp({ store, data, secret, clientId, publicUrl = "", origins = new Set(), preview, devSignin = false, clock = () => Date.now(), fetchImpl = globalThis.fetch }) {
  const startLimit = limiter(STARTS_PER_HOUR, 3600_000, clock);
  const signinLimit = limiter(SIGNINS_PER_10_MIN, 600_000, clock);
  const byUser = serial();
  const byDay = serial();
  const cache = new Map();
  const cached = async (key, f) => {
    const hit = cache.get(key);
    if (hit && clock() - hit.at < CACHE_MS) return hit.value;
    const value = await f();
    cache.set(key, { at: clock(), value });
    return value;
  };
  const forget = (prefix) => {
    for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
  };

  const userFile = (uid) => `users/${uid}.json`;
  const playerFile = (key, uid) => `seasons/${key}/players/${uid}.json`;
  // (the boards apart from the runs: the admin site's Grand Prix tab lists them alone, ../shared/gpStore.mjs)
  const dayFile = (key, day) => `days/${key}/${day}.json`;
  const runFile = (key, uid, run) => `seasons/${key}/runs/${uid}/${run}.json`;
  const getJson = async (name, empty) => (await store.getJson(name))?.data ?? empty;
  const putJson = (name, value, opts) => store.put(name, JSON.stringify(value), "application/json", opts);
  const hidden = () => cached("moderation", async () => new Set((await getJson("moderation.json", {})).hidden ?? []));
  /**
   * The test events (events.json, scheduled from the admin site's Grand Prix tab; src/stage/gp/season.ts testSeason), read within 15
   * seconds, and GP_PREVIEW's for a local run. None when the file can't be read: the real schedule goes on.
   */
  const tests = () => cached("events", async () => {
    let events = [];
    try {
      events = (await getJson("events.json", {})).events ?? [];
    } catch (e) {
      log("WARNING", "gp_events_unread", { error: String(e?.message || e) });
    }
    const m = /^(\d+)@(\d{4}-\d\d-\d\d)$/.exec(preview ?? "");
    if (m && !events.some((e) => e.gp === Number(m[1]) && e.first === m[2])) events = [{ gp: Number(m[1]), first: m[2] }, ...events];
    return events.slice(0, TEST_EVENTS_MAX).map((e) => E.testSeason(e, data.grandPrix)).filter(Boolean);
  });
  const timeOf = (s) => E.seasonNow(s, clock());

  async function season(key) {
    const s = E.seasonByKey(String(key ?? ""), data.grandPrix, await tests());
    if (!s) throw err(404, "no such Grand Prix");
    return s;
  }
  const seasonInfo = (s, now, shifted = 0) => ({ shifted,
    key: s.key, id: s.gp.id, name: s.gp.name, term: s.gp.term, preview: s.preview, info: s.info, times: s.times, days: s.days,
    today: now >= s.times[0] && now < s.times[1] ? E.gameDay(now) : null,
    series: s.gp.series.map((x) => ({ id: x.id, name: x.name, plays: x.plays })),
    rules: E.rulesAt(s.gp.times[0]),
  });
  function user(req) {
    const m = /^Bearer (.+)$/.exec(String(req.headers.authorization || ""));
    return m ? readToken(m[1], secret, clock()) : null;
  }
  /** the signed-in player, whose data still exists (a token outlives "delete my data", the player doesn't) */
  async function needUser(req) {
    const uid = user(req);
    if (!uid || !(await getJson(userFile(uid), null))) throw err(401, "Sign in first.");
    return uid;
  }
  /** the seasons a player has data in, for "delete my data" */
  async function played(uid, key) {
    const u = await getJson(userFile(uid), null);
    if (u && !u.seasons?.includes(key)) await putJson(userFile(uid), { ...u, seasons: [...(u.seasons ?? []), key] });
  }

  async function signIn(profile) {
    const prev = await getJson(userFile(profile.id), null);
    const u = { ...prev, id: profile.id, name: profile.name, joined: prev?.joined ?? clock(), seen: clock(), seasons: prev?.seasons ?? [] };
    await putJson(userFile(u.id), u);
    return { token: signToken(u.id, secret, clock()), user: { id: u.id, name: u.name } };
  }
  /**
   * Sign-in by Discord's authorization code with PKCE (docs/grand-prix.md, "Discord"; #663): the page or app makes a secret (the verifier)
   * and sends Discord only its hash; Discord sends the browser here with a one-time code, kept under the sign-in's id; the page or app then
   * claims it with the verifier, and only then is it swapped with Discord for a token. A code copied from an address is useless without
   * the verifier, which never leaves the page or app until the claim. Works the same for a browser tab, an installed app and a native app.
   */
  const waiting = new Map();
  const prune = () => {
    for (const [id, w] of waiting) if (clock() - w.at > SIGNIN_WAIT_MS) waiting.delete(id);
  };
  const redirectUri = () => `${publicUrl}/auth/discord/callback`;
  /** Discord's return: `state` is the sign-in's id, then "." and where to send a browser tab back (base64url), if it came from one */
  function callback(q) {
    prune();
    const [id, back64] = String(q.get("state") || "").split(".");
    if (!/^[\w-]{16,64}$/.test(id)) return { html: "This sign-in link isn’t valid." };
    if (waiting.size < SIGNIN_WAITING_MAX) waiting.set(id, { code: q.get("code") || null, error: q.get("error_description") || q.get("error"), at: clock() });
    let back = null;
    try {
      back = back64 ? new URL(Buffer.from(back64, "base64url").toString("utf8")) : null;
    } catch {}
    // only back to the site's own pages (GP_ORIGINS)
    if (back && origins.has(back.origin)) {
      back.searchParams.set("gp_signin", id);
      return { to: back.href };
    }
    return { html: q.get("code") ? "Signed in. You can go back to the app." : "Sign-in didn’t finish. Go back to the app and try again." };
  }
  /** The claim: the code waiting under `id`, swapped with Discord using the verifier. Null while it's still waiting. */
  async function claim(id, verifier, ip) {
    prune();
    const w = waiting.get(id);
    if (!w) return null;
    waiting.delete(id);
    if (!w.code) throw err(400, w.error === "access_denied" ? "You cancelled the sign-in." : "Discord didn’t sign you in.");
    if (!signinLimit(ip)) throw err(429, "Too many sign-ins. Try again in a while.");
    const res = await fetchImpl(`${DISCORD}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, grant_type: "authorization_code", code: w.code, redirect_uri: redirectUri(), code_verifier: verifier }),
    });
    if (!res.ok) throw err(401, "Discord didn’t accept that sign-in.");
    const { access_token: token } = await res.json();
    return signIn(await discordUser(token));
  }

  /** Discord's word for whose token it is, if it's one our application was given with `identify` (GET /oauth2/@me) */
  async function discordUser(accessToken) {
    const res = await fetchImpl(`${DISCORD}/oauth2/@me`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) throw err(401, "Discord didn’t accept that sign-in.");
    const me = await res.json();
    if (me.application?.id !== clientId) throw err(401, "That sign-in was for another app.");
    if (!me.scopes?.includes("identify") || !me.user?.id) throw err(401, "Discord didn’t share your account.");
    const name = String(me.user.global_name || me.user.username || "").slice(0, 32) || "Player";
    return { id: `d${me.user.id}`, name };
  }

  /** A day's board, changed by `f` and written back if nobody wrote in between (else read again and retried) */
  function changeDay(key, day, f) {
    return byDay(`${key}/${day}`, async () => {
      for (let tries = 0; ; tries++) {
        const got = await store.getJson(dayFile(key, day));
        const board = got?.data ?? {};
        if (!f(board)) return;
        try {
          await putJson(dayFile(key, day), board, { ifGenerationMatch: got?.generation ?? "0" });
          forget(`rank/${key}/`);
          return;
        } catch (e) {
          if (e.status !== 412 || tries >= 4) throw e;
        }
      }
    });
  }

  /** What a run asks to play, checked: the Grand Prix on now, its stage, a song the stage takes, a deck of the song's term without DR cards */
  async function asked(uid, body) {
    const s = await season(body.season);
    const now = timeOf(s);
    if (now < s.times[0] || now >= s.times[1]) throw err(409, "This Grand Prix isn’t running right now.");
    const series = s.gp.series.find((x) => x.stages.some((st) => st.id === body.stage));
    if (!series) throw err(400, "That stage isn’t in this Grand Prix.");
    const stage = series.stages.find((st) => st.id === body.stage);
    const song = data.songs.get(body.song);
    if (!song || !E.canPlay(stage, song, s.gp.times[0])) throw err(400, "This stage doesn’t take that song.");
    const deck = cleanDeck(body.deck);
    const support = isInt(body.support) && data.cards.has(body.support) ? body.support : 0;
    if (E.hasDrCard(data.lib, deck, support)) throw err(400, "DR cards can’t be used in the Live Grand Prix.");
    // only the cards the game had when it ran (#686), for counted runs and rehearsals alike
    const later = E.notOutYet(data.lib, deck, support, s.gp.times[0]);
    if (later.length) throw err(400, `Not in the game yet when this ran: ${later.map((c) => c.name).join(", ")}.`);
    try {
      E.buildSet(data.lib, song, stage, [], deck, undefined, support, s.gp.times[0]);
    } catch (e) {
      throw err(400, "This deck can’t be used here.");
    }
    if (!startLimit(uid)) throw err(429, "Too many runs. Try again in a while.");
    return { now, real: clock(), s, series, stage, song, deck, support };
  }
  const locked = (player, stage) => stage.after && !player.clears.includes(stage.after);
  /** a record replayed on the set the service builds itself: the live, its LOVE, the stars and the Pt. */
  async function judge(s, stage, song, deck, support, record) {
    const set = E.buildSet(data.lib, song, stage, await data.chart(song.id), deck, undefined, support, s.gp.times[0]); // scored as its time's client (rules.ts)
    let live;
    try {
      live = E.replay(set, BONUS, record);
    } catch (e) {
      log("WARNING", "gp_record_refused", { error: String(e.message) });
      throw err(400, "This run couldn’t be checked.");
    }
    if (live.state !== "finished") throw err(400, "This run ended before the song did.");
    const love = live.score.total;
    const stars = stage.scores.filter((x) => love >= BigInt(x)).length;
    const rows = E.bonusRows(s.gp, set.deck, [song.center, ...song.singers], stage.clear, stars);
    return { love, stars, rows, pt: E.grandPrixPoints(love, rows) };
  }
  /** a cleared stage opens the one after it (GrandPrixReleaseCondition), whether the run was counted or a rehearsal */
  const cleared = (player, stage) => !player.clears.includes(stage.id) && player.clears.push(stage.id) > 0;

  /**
   * A rehearsal (リハーサル): any number, never ranked, played on the page's own seed and sent when it's over, so the service can see the
   * stages it clears (they open the next, as counted runs' do)
   */
  async function rehearsal(uid, body) {
    const { s, stage, song, deck, support } = await asked(uid, body);
    return byUser(uid, async () => {
      const player = await getJson(playerFile(s.key, uid), { clears: [], plays: {}, best: {} });
      if (locked(player, stage)) throw err(403, "Clear the previous stage first.");
      const j = await judge(s, stage, song, deck, support, body.log);
      if (j.stars > 0 && cleared(player, stage)) {
        await played(uid, s.key);
        await putJson(playerFile(s.key, uid), player);
      }
      log("INFO", "gp_rehearsal", { user: uid, season: s.key, stage: stage.id, love: String(j.love), stars: j.stars });
      return { love: String(j.love), pt: String(j.pt), stars: j.stars, rows: j.rows, best: "0", isBest: false, counted: false };
    });
  }

  async function start(uid, body) {
    // (the day is the season's, on its own time; the start is real time, for the finish's window)
    const { now, real, s, series, stage, song, deck, support } = await asked(uid, body);
    return byUser(uid, async () => {
      const player = await getJson(playerFile(s.key, uid), { clears: [], plays: {}, best: {} });
      if (locked(player, stage)) throw err(403, "Clear the previous stage first.");
      const day = E.gameDay(now);
      const used = player.plays[day]?.[series.id] ?? 0;
      if (series.plays > 0 && used >= series.plays) throw err(409, "No plays left on this stage today.");
      const run = randomBytes(12).toString("base64url");
      const seed = randomBytes(4).readUInt32LE(0);
      await putJson(runFile(s.key, uid, run), {
        run, user: uid, season: s.key, series: series.id, stage: stage.id, song: song.id, deck, support, seed, day, started: real,
      }, { ifGenerationMatch: "0" });
      await played(uid, s.key);
      player.plays[day] = { ...player.plays[day], [series.id]: used + 1 };
      await putJson(playerFile(s.key, uid), player);
      log("INFO", "gp_run_started", { user: uid, season: s.key, stage: stage.id, song: song.id });
      return { run, seed };
    });
  }

  async function finish(uid, body) {
    const now = clock();
    const s = await season(body.season);
    if (typeof body.run !== "string" || !/^[\w-]{16}$/.test(body.run)) throw err(400, "bad run");
    return byUser(uid, async () => {
      const got = await store.getJson(runFile(s.key, uid, body.run));
      if (!got) throw err(404, "no such run");
      const r = got.data;
      if (r.finished) throw err(409, "This run was already counted.");
      const song = data.songs.get(r.song);
      if (now > r.started + song.playTime + FINISH_GRACE_MS) throw err(409, "This run came in too late to count.");
      const series = s.gp.series.find((x) => x.id === r.series);
      const stage = series.stages.find((st) => st.id === r.stage);
      const log0 = body.log;
      if (log0?.seed !== r.seed) throw err(400, "This run couldn’t be checked.");
      const { love, stars, rows, pt } = await judge(s, stage, song, r.deck, r.support, log0);
      const claimed = typeof body.love === "string" ? body.love : null;
      if (claimed !== null && claimed !== String(love)) log("WARNING", "gp_run_differs", { user: uid, season: s.key, run: r.run, claimed, love: String(love) });
      // the player's file and the board first, the run marked in last: each write only ever raises a best, so a finish that failed
      // part way can be sent again

      const player = await getJson(playerFile(s.key, uid), { clears: [], plays: {}, best: {} });
      let changed = stars > 0 && cleared(player, stage);
      const had = player.best[r.day]?.[r.series];
      // (sent again after a failure part way: the best it was over is the one kept with it)
      const before = BigInt(had?.run === r.run ? had.before ?? 0 : had?.pt ?? 0);
      const isBest = pt > before;
      const entry = { pt: String(pt), love: String(love), stage: stage.id, song: song.id, at: had?.run === r.run ? had.at : now, run: r.run };
      if (isBest && had?.run !== r.run) {
        player.best[r.day] = { ...player.best[r.day], [r.series]: { ...entry, before: String(before) } };
        changed = true;
      }
      if (changed) await putJson(playerFile(s.key, uid), player);
      if (isBest) {
        const name = (await getJson(userFile(uid), null))?.name ?? "Player";
        await changeDay(s.key, r.day, (board) => {
          const e = (board[uid] ??= { name, series: {} });
          if (BigInt(e.series[r.series]?.pt ?? 0) >= pt) return false;
          e.name = name;
          e.series[r.series] = entry;
          return true;
        });
      }
      await putJson(runFile(s.key, uid, r.run), { ...r, finished: now, log: log0, love: String(love), pt: String(pt), stars, claimed }, { ifGenerationMatch: got.generation });
      log("INFO", "gp_run_finished", { user: uid, season: s.key, stage: stage.id, love: String(love), pt: String(pt), best: isBest });
      // (best: the day's best on the series before this run, which the result's "what it added" is counted from)
      return { love: String(love), pt: String(pt), stars, rows, best: String(before), isBest, counted: true };
    });
  }

  const board = (key, day) => cached(`rank/${key}/day/${day}`, () => getJson(dayFile(key, day), {}));
  async function ranking(s, which, day, uid) {
    const hide = await hidden();
    const series = s.gp.series.map((x) => String(x.id));
    let ranked;
    if (which === "event") {
      const today = E.gameDay(timeOf(s));
      const days = s.days.filter((d) => d <= today);
      ranked = E.scoreRanking(await Promise.all(days.map(async (d) => E.dayScores(await board(s.key, d), series, data.dailyPoints, hide))));
    } else {
      if (!s.days.includes(day)) throw err(400, "not one of its days");
      const b = await board(s.key, day);
      ranked = which === "solo" ? E.scoreRanking([E.dayScores(b, series, data.dailyPoints, hide)]) : series.includes(which) ? E.stageRanking(b, which, hide) : null;
      if (!ranked) throw err(400, "no such ranking");
    }
    return { board: which, day: which === "event" ? null : day, players: ranked.length, top: ranked.slice(0, RANKING_TOP), me: uid ? ranked.find((r) => r.user === uid) ?? null : null };
  }

  async function me(uid) {
    const u = await getJson(userFile(uid), null);
    if (!u) throw err(401, "Sign in first.");
    const cur = E.currentSeason(data.grandPrix, clock(), await tests());
    const player = cur ? await getJson(playerFile(cur.season.key, uid), { clears: [], plays: {}, best: {} }) : null;
    return { user: { id: u.id, name: u.name }, season: cur?.season.key ?? null, player };
  }

  /** "Delete my data": the player, their runs and their places on every board */
  async function forgetMe(uid) {
    return byUser(uid, async () => {
      const u = await getJson(userFile(uid), null);
      for (const key of u?.seasons ?? []) {
        for (const o of await store.list(`seasons/${key}/runs/${uid}/`)) await store.delete(o.name);
        // on a day's board only where they had a best that day
        const player = await getJson(playerFile(key, uid), { best: {} });
        for (const day of Object.keys(player.best)) await changeDay(key, day, (b) => (b[uid] ? (delete b[uid], true) : false));
        await store.delete(playerFile(key, uid));
      }
      await store.delete(userFile(uid));
      log("INFO", "gp_user_deleted", { user: uid });
    });
  }

  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin || !origins.has(origin)) return false;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    return true;
  }

  return async function handle(req, res) {
    const url = new URL(req.url, "http://x");
    const path = url.pathname;
    const allowed = cors(req, res);
    try {
      if (req.method === "OPTIONS") {
        if (!allowed) return send(res, 403, "not allowed");
        res.writeHead(204, { "Access-Control-Allow-Methods": "GET, POST, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600" });
        return res.end();
      }
      if (req.method === "GET" && path === "/health") return send(res, 200, "ok");
      // a write is JSON with a bearer token: no form can send one, and no cookie is ever read
      if (req.method === "POST" && !String(req.headers["content-type"] || "").startsWith("application/json")) throw err(415, "JSON only");
      if (req.method === "GET" && path === "/season") {
        const real = clock();
        const cur = E.currentSeason(data.grandPrix, real, await tests());
        const now = cur?.now ?? real;
        return send(res, 200, { now, status: cur?.status ?? null, season: cur ? seasonInfo(cur.season, now, now - real) : null });
      }
      // the schedule, for the admin site's Grand Prix tab: every personal Grand Prix, the anniversaries to come, the test events
      if (req.method === "GET" && path === "/schedule") {
        const now = clock();
        const year = new Date(now).getUTCFullYear();
        const brief = (x) => ({ key: x.key, id: x.gp.id, name: x.gp.name, times: x.times, days: x.days, status: E.statusOf(x, now), today: E.statusOf(x, now) === "open" ? E.gameDay(timeOf(x)) : null, now: timeOf(x) });
        return send(res, 200, {
          now,
          shown: E.currentSeason(data.grandPrix, now, await tests())?.season.key ?? null,
          grandPrix: data.grandPrix.map((g) => ({ id: g.id, name: g.name, term: g.term, ran: g.times })),
          anniversaries: [year, year + 1].flatMap((y) => E.seasonsOf(y, data.grandPrix)).filter((x) => E.statusOf(x, now) !== "over").slice(0, 12).map(brief),
          tests: (await tests()).map((x) => ({ ...brief(x), offsetMs: x.offset ?? 0, off: !!x.off })),
        });
      }
      if (req.method === "GET" && path === "/auth/discord/callback") {
        const r = callback(url.searchParams);
        if (r.to) {
          res.writeHead(302, { Location: r.to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
          return res.end();
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "X-Robots-Tag": "noindex" });
        return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Live Grand Prix</title><body style="font:16px system-ui;background:#0b0f17;color:#e8ecf4;display:grid;place-items:center;min-height:90vh;text-align:center;padding:16px"><p>${r.html}</p>`);
      }
      if (req.method === "POST" && path === "/auth/discord/claim") {
        const { id, verifier } = await readJsonBody(req);
        if (typeof id !== "string" || !/^[\w-]{16,64}$/.test(id)) throw err(400, "no sign-in id");
        if (typeof verifier !== "string" || !/^[\w.~-]{43,128}$/.test(verifier)) throw err(400, "no verifier");
        const out = await claim(id, verifier, clientIp(req.headers, req.socket.remoteAddress));
        if (!out) return send(res, 202, { waiting: true });
        log("INFO", "gp_signed_in", { user: out.user.id });
        return send(res, 200, out);
      }
      // a local run's own sign-in, for trying the service without Discord (GP_DEV_SIGNIN=1, and only from this machine)
      if (req.method === "POST" && path === "/auth/dev" && devSignin && isLocal(req)) {
        const { name } = await readJsonBody(req);
        const n = String(name || "dev").replace(/[^\w ]/g, "").slice(0, 20) || "dev";
        return send(res, 200, await signIn({ id: `dev-${n.replace(/ /g, "_")}`, name: n }));
      }
      if (req.method === "GET" && path === "/me") return send(res, 200, await me(await needUser(req)));
      if (req.method === "DELETE" && path === "/me") return await forgetMe(await needUser(req)), send(res, 200, { deleted: true });
      if (req.method === "POST" && path === "/run/start") return send(res, 200, await start(await needUser(req), await readJsonBody(req)));
      if (req.method === "POST" && path === "/run/rehearsal") return send(res, 200, await rehearsal(await needUser(req), await readJsonBody(req, RUN_MAX_BODY)));
      if (req.method === "POST" && path === "/run/finish") return send(res, 200, await finish(await needUser(req), await readJsonBody(req, RUN_MAX_BODY)));
      if (req.method === "GET" && path === "/ranking") {
        const s = await season(url.searchParams.get("season"));
        return send(res, 200, await ranking(s, url.searchParams.get("board") ?? "solo", url.searchParams.get("day") ?? "", user(req)));
      }
      return send(res, 404, "not found");
    } catch (e) {
      const status = e.status ?? 500;
      if (status >= 500) log("ERROR", "gp_error", { path, error: String(e?.stack || e) });
      return send(res, status, { error: e.expose || status < 500 ? e.message : "something went wrong" });
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const project = env.PROJECT_ID || "hasu-archive";
  const store = env.GP_LOCAL_DIR ? createDirStore(env.GP_LOCAL_DIR) : createGcsStore({ bucket: env.GP_BUCKET, getAccessToken: createMetadataAuth() });
  const data = loadData(env.GP_DATA_DIR || (existsSync(join(HERE, "data")) ? join(HERE, "data") : join(HERE, "../../public/data/idol-stage")));
  const secret = env.SESSION_SECRET || (env.GP_LOCAL_DIR ? "local" : "");
  if (!secret) throw new Error("SESSION_SECRET is unset");
  const handle = createApp({
    store, data, secret, clientId: env.DISCORD_CLIENT_ID || "", publicUrl: (env.GP_PUBLIC_URL || `http://localhost:${env.PORT || 8080}`).replace(/\/+$/, ""), preview: env.GP_PREVIEW || undefined, devSignin: env.GP_DEV_SIGNIN === "1",
    origins: new Set(String(env.GP_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)),
  });
  const port = Number(env.PORT || 8080);
  http.createServer(handle).listen(port, () => log("INFO", "gp_listening", { port, project, preview: env.GP_PREVIEW || null }));
}

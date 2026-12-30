// The Grand Prix service (server.mjs), on a local folder and a stand-in Discord:
//   node --experimental-strip-types --test services/gp/server.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Live } from "../../src/stage/engine/live.ts";
import { buildSet, canPlace, canPlay, outBy } from "../../src/stage/library.ts";
import { record, seededRng } from "../../src/stage/replay.ts";
import { clientIp, createApp, loadData, readToken, signToken } from "./server.mjs";
import { createDirStore } from "./store.mjs";
import { dayStart, previewSeason } from "../../src/stage/gp/season.ts";

const DATA = new URL("../../public/data/idol-stage/", import.meta.url).pathname;
const rental = JSON.parse(readFileSync(join(DATA, "rental.json"), "utf8"));
const CLIENT = "1586668121438158973";
const PREVIEW = "803107@2026-12-27";
const SEASON = "803107-p2026-12-27";
/** 2026-12-27 12:00 JST: the preview's first day, after its 10:00 start */
const NOON = Date.parse("2026-12-27T03:00:00Z");

const PUBLIC = "https://gp.example";
const sha = (v) => createHash("sha256").update(v).digest("base64url");
const newVerifier = () => randomBytes(32).toString("base64url");
/**
 * Discord, standing in: the authorization codes it gave (each with the token it's for and the PKCE challenge it was sent), its token
 * endpoint (form-encoded, no client secret, the verifier checked against the challenge, the redirect URL ours) and /oauth2/@me
 */
const discord = (tokens, codes) => async (url, opts = {}) => {
  if (url === "https://discord.com/api/v10/oauth2/token") {
    assert.equal(opts.headers["Content-Type"], "application/x-www-form-urlencoded");
    const f = new URLSearchParams(String(opts.body));
    assert.equal(f.get("client_secret"), null);
    const c = codes.get(f.get("code"));
    codes.delete(f.get("code"));
    const ok = c && f.get("client_id") === CLIENT && f.get("grant_type") === "authorization_code" && f.get("redirect_uri") === `${PUBLIC}/auth/discord/callback`
      && sha(f.get("code_verifier") ?? "") === c.challenge;
    return ok ? new Response(JSON.stringify({ access_token: c.token, token_type: "Bearer" })) : new Response('{"error":"invalid_grant"}', { status: 400 });
  }
  assert.equal(url, "https://discord.com/api/v10/oauth2/@me");
  const t = tokens[opts.headers.Authorization.replace("Bearer ", "")];
  return t ? new Response(JSON.stringify(t)) : new Response("{}", { status: 401 });
};
const me = (id, name, app = CLIENT) => ({ application: { id: app }, scopes: ["identify"], user: { id, username: name.toLowerCase(), global_name: name } });

async function serve(t, { clock = () => NOON } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gp-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = loadData(DATA);
  const codes = new Map();
  const handle = createApp({
    store: createDirStore(dir), data, secret: "s", clientId: CLIENT, publicUrl: PUBLIC, preview: PREVIEW, clock, origins: new Set(["https://beta.example"]),
    fetchImpl: discord({ a: me("1", "Kaho"), b: me("2", "Sayaka"), other: me("3", "X", "999") }, codes),
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  /**
   * A sign-in as a page makes it: Discord gives a code for `who`'s token (the challenge of `verifier` kept with it), sends the browser to
   * the callback (with the page to go back to, if any), and the page claims it with `claimWith`. -> the claim's answer, and the callback's
   */
  const signin = async (who, { verifier = newVerifier(), claimWith = verifier, back, error } = {}) => {
    const id = randomBytes(18).toString("base64url");
    const code = `code-${id}`;
    if (!error) codes.set(code, { token: who, challenge: sha(verifier) });
    const state = back ? `${id}.${Buffer.from(back).toString("base64url")}` : id;
    const q = error ? `error=${error}&state=${state}` : `code=${code}&state=${state}`;
    const cb = await fetch(`${base}/auth/discord/callback?${q}`, { redirect: "manual" });
    const claim = await call("POST", "/auth/discord/claim", { id, verifier: claimWith });
    return Object.assign(claim, { id, callback: cb });
  };
  return { call, data, base, dir, signin };
}

/** a 103期 stage of the preview's ステージA with its own song, and a 103期 rental deck with the cards the game had by then (#686):
 *  the game's last lent deck holds some that came out later, each swapped for one of the same member and place that hadn't */
function pick(data, which = 0) {
  const gp = data.grandPrix.find((g) => g.id === 803107);
  const stage = gp.series[which].stages[0];
  const song = data.lib.songs.find((s) => canPlay(stage, s, gp.times[0]) && rental.some((r) => r.term === s.term));
  const d = rental.find((r) => r.term === song.term);
  const byId = new Map(data.lib.cards.cards.map((c) => [c.id, c]));
  const used = new Set(d.slots.flatMap((sl) => sl.slice(1)).map((id) => byId.get(id)?.series));
  const ok = (id) => !id || outBy(data.lib, byId.get(id), gp.times[0]);
  const swap = (chara, side) => {
    const c = data.lib.cards.cards.find((x) => x.rarity !== 8 && !used.has(x.series) && canPlace(data.lib, x, d.term, chara, side) && outBy(data.lib, x, gp.times[0]));
    used.add(c.series);
    return c.id;
  };
  const slots = d.slots.map(([chara, ...ids]) => [chara, ...ids.map((id, i) => (ok(id) ? id : swap(chara, i > 0)))]);
  const ace = slots.some((sl) => sl.slice(1).includes(d.ace)) ? d.ace : 0;
  return { gp, stage, song, deck: { term: d.term, ace, slots } };
}

/** plays a live as a page would, its record kept (replay.test.mjs's player) */
async function play(data, { gp, stage, song, deck }, seed) {
  const set = buildSet(data.lib, song, stage, await data.chart(song.id), deck, undefined, 0, gp.times[0]); // its time's rules, as the page plays it
  const live = new Live(set, { love: 0, fanLevels: {} }, seededRng(seed));
  const log = record(live, seed);
  const r = seededRng(seed ^ 0x5bd1e995);
  Object.assign(live.auto, { skills: true, collect: true });
  live.start();
  for (let t = 0; live.state !== "finished";) {
    t += (8 + r(25)) / 1000;
    if (r(100) < 5) live.use(r(Math.max(1, live.hand.cards.length)));
    live.tick(t);
  }
  return { log, love: String(live.score.total) };
}

test("tokens are signed and expire", () => {
  const t = signToken("d1", "k", NOON);
  assert.equal(readToken(t, "k", NOON), "d1");
  assert.equal(readToken(t, "other", NOON), null);
  assert.equal(readToken(t, "k", NOON + 31 * 24 * 3600_000), null);
  assert.equal(readToken(`${t}x`, "k", NOON), null);
});

test("sign-in by code and PKCE: only our application's, only with the verifier, the code once, back only to our pages", async (t) => {
  const { call, signin } = await serve(t);
  const ok = await signin("a");
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.user, { id: "d1", name: "Kaho" });
  assert.equal((await call("GET", "/me", null, ok.body.token)).body.user.name, "Kaho");
  assert.equal((await call("GET", "/me")).status, 401);
  // another application's token, a token Discord doesn't know, the wrong verifier, Discord's refusal
  assert.equal((await signin("other")).status, 401);
  assert.equal((await signin("nope")).status, 401);
  assert.equal((await signin("a", { claimWith: newVerifier() })).status, 401);
  const refused = await signin("a", { error: "access_denied" });
  assert.deepEqual([refused.status, refused.body.error], [400, "You cancelled the sign-in."]);
  // a claim before Discord's return waits; the code is claimed once
  assert.deepEqual((await call("POST", "/auth/discord/claim", { id: "x".repeat(24), verifier: newVerifier() })).body, { waiting: true });
  const once = await signin("b");
  assert.equal(once.status, 200);
  assert.equal((await call("POST", "/auth/discord/claim", { id: once.id, verifier: newVerifier() })).status, 202);
  assert.equal((await call("POST", "/auth/discord/claim", { id: once.id, verifier: "short" })).status, 400);
  // a browser tab is sent back to its page, an allowed origin only; an app gets a page saying to go back to it
  const tab = await signin("a", { back: "https://beta.example/stage.html?mode=grandprix" });
  assert.equal(tab.callback.status, 302);
  assert.equal(tab.callback.headers.get("location"), `https://beta.example/stage.html?mode=grandprix&gp_signin=${tab.id}`);
  const evil = await signin("a", { back: "https://evil.example/" });
  assert.equal(evil.callback.status, 200);
  assert.match(await evil.callback.text(), /go back to the app/);
  // a local run's own sign-in is off unless asked for
  assert.equal((await call("POST", "/auth/dev", { name: "x" })).status, 404);
});

test("the season: the preview is on, its days and series", async (t) => {
  const { call, signin } = await serve(t);
  const { body } = await call("GET", "/season");
  assert.equal(body.status, "open");
  assert.equal(body.season.key, SEASON);
  assert.equal(body.season.today, "2026-12-27");
  assert.deepEqual(body.season.series.map((s) => s.name), ["ステージA", "ステージB", "ステージC"]);
});

test("a counted run: the server replays its record, ranks the LOVE it gets, and counts the play", async (t) => {
  const { call, data, signin } = await serve(t);
  const token = (await signin("a")).body.token;
  const p = pick(data);
  const started = await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck }, token);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { log, love } = await play(data, p, started.body.seed);
  const done = await call("POST", "/run/finish", { season: SEASON, run: started.body.run, log, love }, token);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.love, love);
  assert.ok(BigInt(done.body.pt) >= BigInt(love));
  assert.equal(done.body.isBest, true);
  assert.equal(done.body.best, "0"); // the best before it
  // in once only
  assert.equal((await call("POST", "/run/finish", { season: SEASON, run: started.body.run, log, love }, token)).status, 409);
  // ステージA allows one counted run a day (PlayLimitCount 1)
  const again = await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck }, token);
  assert.equal(again.status, 409);
  // a rehearsal can go on, on the page's own seed
  const reh = await play(data, p, 42);
  const r2 = await call("POST", "/run/rehearsal", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck, log: reh.log }, token);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.love, reh.love);

  const stage = await call("GET", `/ranking?season=${SEASON}&board=${p.gp.series[0].id}&day=2026-12-27`, null, token);
  assert.deepEqual(stage.body.top.map((r) => [r.name, r.rank, r.value]), [["Kaho", 1, done.body.pt]]);
  assert.equal(stage.body.me.rank, 1);
  const solo = await call("GET", `/ranking?season=${SEASON}&board=solo&day=2026-12-27`);
  assert.deepEqual(solo.body.top.map((r) => [r.name, r.value]), [["Kaho", "3000000"]]);
  assert.equal(solo.body.me, null);
  const event = await call("GET", `/ranking?season=${SEASON}&board=event`);
  assert.equal(event.body.top[0].value, "3000000");
  const mine = await call("GET", "/me", null, token);
  assert.equal(mine.body.player.plays["2026-12-27"][p.gp.series[0].id], 1);
  assert.ok(mine.body.player.clears.includes(p.stage.id) === done.body.stars > 0);
});

test("a changed record, another run's record, a stage still locked and a DR card are refused", async (t) => {
  const { call, data, signin } = await serve(t);
  const token = (await signin("b")).body.token;
  const p = pick(data, 1);
  const start = () => call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck }, token);
  // the stage after it opens once it's cleared
  const locked = p.gp.series[1].stages[1];
  const lockedSong = data.lib.songs.find((s) => canPlay(locked, s, p.gp.times[0]) && s.term === p.song.term);
  const r = await call("POST", "/run/start", { season: SEASON, stage: locked.id, song: lockedSong.id, deck: p.deck }, token);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  const s1 = (await start()).body;
  const { log, love } = await play(data, p, s1.seed);
  // the record of another seed
  assert.equal((await call("POST", "/run/finish", { season: SEASON, run: s1.run, log: { ...log, seed: s1.seed + 1 } }, token)).status, 400);
  // cut short
  const short = { ...log, ticks: log.ticks.slice(0, 100), acts: log.acts.filter((a) => a[0] <= 100) };
  assert.equal((await call("POST", "/run/finish", { season: SEASON, run: s1.run, log: short }, token)).status, 400);
  // what the page says it got doesn't matter: the replay's LOVE is what counts
  const ok = await call("POST", "/run/finish", { season: SEASON, run: s1.run, log, love: "999999999999" }, token);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.love, love);

  // (its one play today is used: it's tried as a rehearsal)
  const next = await play(data, { gp: p.gp, stage: locked, song: lockedSong, deck: p.deck }, 7);
  const tried = await call("POST", "/run/rehearsal", { season: SEASON, stage: locked.id, song: lockedSong.id, deck: p.deck, log: next.log }, token);
  assert.equal(tried.status, ok.body.stars > 0 ? 200 : 403);
  const dr = data.lib.cards.cards.find((c) => c.rarity === 8 && c.chara === p.deck.slots[0][0]);
  const withDr = { ...p.deck, slots: p.deck.slots.map((s, i) => (i === 0 ? [s[0], dr.id, s[2], s[3]] : s)) };
  assert.equal((await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: withDr }, token)).status, 400);
  // a card that came out after the Grand Prix began (#686): refused for a counted run and a rehearsal alike
  const later = data.lib.cards.cards.find((c) => c.rarity !== 8 && c.since > p.gp.times[0] && c.chara === p.deck.slots[0][0] && !c.fits);
  const withLater = { ...p.deck, slots: p.deck.slots.map((s, i) => (i === 0 ? [s[0], later.id, s[2], s[3]] : s)) };
  const refused = await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: withLater }, token);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Not in the game yet/);
  assert.equal((await call("POST", "/run/rehearsal", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: withLater, log: next.log }, token)).status, 400);
  assert.equal((await call("POST", "/run/start", { season: "803101-2027", stage: p.stage.id, song: p.song.id, deck: p.deck }, token)).status, 409);
});

test("CORS for the beta's origin only; writes are JSON", async (t) => {
  const { base } = await serve(t);
  const pre = await fetch(`${base}/run/start`, { method: "OPTIONS", headers: { Origin: "https://beta.example" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "https://beta.example");
  assert.equal((await fetch(`${base}/run/start`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await fetch(`${base}/auth/discord/claim`, { method: "POST", body: "id=a" })).status, 415);
});

test("delete my data takes the player off the boards", async (t) => {
  const { call, data, dir, signin } = await serve(t);
  const token = (await signin("a")).body.token;
  const p = pick(data);
  const s = (await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck }, token)).body;
  const { log } = await play(data, p, s.seed);
  await call("POST", "/run/finish", { season: SEASON, run: s.run, log }, token);
  // the day's board apart from the runs (the admin site's Grand Prix tab lists days/ alone)
  const board = join(dir, "days", SEASON, "2026-12-27.json");
  assert.ok(JSON.parse(readFileSync(board, "utf8")).d1);
  assert.equal((await call("DELETE", "/me", null, token)).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(board, "utf8")), {});
  const ranked = await call("GET", `/ranking?season=${SEASON}&board=${p.gp.series[0].id}&day=2026-12-27`);
  assert.equal(ranked.body.players, 0);
  assert.equal((await call("GET", "/me", null, token)).status, 401);
  // the token outlives the data, not the player: it writes nothing more
  assert.equal((await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck }, token)).status, 401);
});

test("delete my data takes a season of rehearsals only too", async (t) => {
  const { call, data, dir, signin } = await serve(t);
  const token = (await signin("b")).body.token;
  const p = pick(data);
  for (let seed = 1; seed < 6; seed++) {
    const { log } = await play(data, p, seed);
    if ((await call("POST", "/run/rehearsal", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck, log }, token)).body.stars > 0) break;
  }
  const file = join(dir, "seasons", SEASON, "players", "d2.json");
  assert.ok(existsSync(file), "a clear was kept");
  await call("DELETE", "/me", null, token);
  assert.ok(!existsSync(file));
});

test("the caller's address is the last one Cloud Run added, not one it was sent", () => {
  assert.equal(clientIp({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }), "203.0.113.9");
  assert.equal(clientIp({ "x-forwarded-for": "203.0.113.9, 169.254.1.1" }), "203.0.113.9");
  assert.equal(clientIp({}, "::1"), "::1");
});

/** a counted run from start to finish, the clock moved to `finishAt` before it's sent (if given) */
async function counted(call, data, token, which, setNow, finishAt) {
  const p = pick(data, which);
  const started = await call("POST", "/run/start", { season: SEASON, stage: p.stage.id, song: p.song.id, deck: p.deck }, token);
  if (started.status !== 200) return started;
  const { log, love } = await play(data, p, started.body.seed);
  if (finishAt !== undefined) setNow(finishAt);
  return call("POST", "/run/finish", { season: SEASON, run: started.body.run, log, love }, token);
}

test("a whole Grand Prix on a stepped clock: its start, each day's plays and boards, a run across 04:00, the last run, the results", async (t) => {
  let now = 0;
  const setNow = (v) => (now = v);
  const { call, data, dir, signin } = await serve(t, { clock: () => now });
  const ps = previewSeason(PREVIEW, data.grandPrix);
  const [open, close] = ps.times;
  const at = (day) => dayStart(day);
  const status = async () => (await call("GET", "/season")).body;
  const board = (day) => JSON.parse(readFileSync(join(dir, "days", SEASON, `${day}.json`), "utf8"));
  now = open - 1;
  const token = (await signin("a")).body.token;

  // before it opens: the next to come, and no run
  assert.deepEqual([(await status()).status, (await status()).season.key], ["next", SEASON]);
  assert.equal((await counted(call, data, token, 0, setNow)).status, 409);

  // day 1: one counted run on ステージA, then none left
  now = open + 3600_000;
  assert.deepEqual([(await status()).status, (await status()).season.today], ["open", "2026-12-27"]);
  assert.equal((await counted(call, data, token, 0, setNow)).status, 200);
  assert.equal((await counted(call, data, token, 0, setNow)).status, 409);

  // started at 03:59 JST, sent at 04:01: the day it started
  now = at("2026-12-28") - 60_000;
  assert.equal((await counted(call, data, token, 1, setNow, at("2026-12-28") + 60_000)).status, 200);
  assert.ok(board("2026-12-27").d1.series[pick(data, 1).gp.series[1].id]);
  assert.equal((await status()).season.today, "2026-12-28");

  // day 2: ステージA's play is back; day 1's boards stay as they were
  assert.equal((await counted(call, data, token, 0, setNow)).status, 200);
  const solo = async (day) => (await call("GET", `/ranking?season=${SEASON}&board=solo&day=${day}`)).body.top[0]?.value;
  assert.equal(await solo("2026-12-27"), "6000000"); // first on two series
  assert.equal(await solo("2026-12-28"), "3000000");
  // a day nobody plays leaves no board, and the event's score is the days' added
  now = at("2026-12-30") + 3600_000;
  assert.equal(await solo("2026-12-29"), undefined);
  assert.equal((await call("GET", `/ranking?season=${SEASON}&board=event`)).body.top[0].value, "9000000");

  // the last run: started 2 minutes before the end, sent after it, on the last day (2027-01-01: over the year's turn)
  now = close - 120_000;
  assert.equal((await counted(call, data, token, 2, setNow, close + 60_000)).status, 200);
  assert.ok(board("2027-01-01").d1);
  assert.equal((await counted(call, data, token, 0, setNow)).status, 409);
  assert.equal((await status()).status, "results");

  // its results come down: the real 103期第7回 is next
  now = ps.info[1] + 1;
  assert.deepEqual([(await status()).status, (await status()).season.key], ["next", "803107-2027"]);

  // a real Grand Prix announced but not on: no runs
  now = Date.parse("2027-07-06T00:00:00Z");
  assert.deepEqual([(await status()).status, (await status()).season.key], ["notice", "803101-2027"]);
});

test("a test event's clock moves (events.json); a real season's doesn't", async (t) => {
  let now = previewSeason(PREVIEW, loadData(DATA).grandPrix).times[0] + 3600_000;
  const { call, data, dir, signin } = await serve(t, { clock: () => now });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.json"), JSON.stringify({ events: [{ gp: 803107, first: "2026-12-27", offsetMs: 24 * 3600_000 }] }));
  const token = (await signin("a")).body.token;
  const s = (await call("GET", "/season")).body;
  assert.deepEqual([s.season.today, s.season.shifted], ["2026-12-28", 24 * 3600_000]);
  assert.equal((await counted(call, data, token, 0, (v) => (now = v))).status, 200);
  assert.ok(existsSync(join(dir, "days", SEASON, "2026-12-28.json")));
  assert.ok(!existsSync(join(dir, "days", SEASON, "2026-12-27.json")));
});

test("a clock past ±60 days is ignored", async (t) => {
  const now = previewSeason(PREVIEW, loadData(DATA).grandPrix).times[0] + 3600_000;
  const { call, dir, signin } = await serve(t, { clock: () => now });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.json"), JSON.stringify({ events: [{ gp: 803107, first: "2026-12-27", offsetMs: 1e17 }] }));
  const s = (await call("GET", "/season")).body;
  assert.deepEqual([s.season.today, s.season.shifted], ["2026-12-27", 0]);
});

test("test events scheduled in events.json: the newest up is shown, and /schedule lists them with the anniversaries", async (t) => {
  const now = Date.parse("2026-12-28T03:00:00Z");
  const { call, dir, signin } = await serve(t, { clock: () => now });
  mkdirSync(dir, { recursive: true });
  const write = (events) => writeFileSync(join(dir, "events.json"), JSON.stringify({ events }));
  write([{ gp: 805112, first: "2026-12-28" }]);
  // (the local run's GP_PREVIEW is listed first; the scheduled one, newer, shows)
  assert.equal((await call("GET", "/season")).body.season.key, "805112-p2026-12-28");
  const sched = (await call("GET", "/schedule")).body;
  assert.deepEqual(sched.tests.map((x) => [x.key, x.status, x.today]), [[SEASON, "open", "2026-12-28"], ["805112-p2026-12-28", "open", "2026-12-28"]]);
  assert.equal(sched.shown, "805112-p2026-12-28");
  assert.equal(sched.anniversaries[0].key, "803107-2027");
  assert.ok(sched.grandPrix.some((g) => g.id === 806101 && g.ran.length === 2));
});

test("a test event taken off leaves the banner, its rankings readable", async (t) => {
  const now = Date.parse("2026-12-28T03:00:00Z");
  const { call, dir, signin } = await serve(t, { clock: () => now });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.json"), JSON.stringify({ events: [{ gp: 805112, first: "2026-12-28", off: true }] }));
  assert.equal((await call("GET", "/season")).body.season.key, SEASON);
  assert.equal((await call("GET", "/ranking?season=805112-p2026-12-28&board=solo&day=2026-12-28")).status, 200);
});

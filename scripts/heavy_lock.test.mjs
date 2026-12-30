// heavy_lock.mjs with dummy holders that sleep (no Chrome), each in a HOME of its own so the Mac's real lock is never
// touched: first come first served, a SIGKILLed waiter's ticket cleared, a SIGKILLed holder's lock taken over, runs
// sharing the Mac when the (injected) memory fits, a Unity waiting for a Unity passed but nobody passing an exclusive or
// a waiter short of memory, memory pressure 2 admitting only at the free memory floor or above, an exclusive run
// alone, the lock file handed between holders, the memory history, decide()'s rules, and nobody holding it at once with
// a copy from before the queue or the slots (lock file only).
// node --test scripts/heavy_lock.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { availableGb, capped, decide, expectedGb, keyOf, thermalWarnings } from "./heavy_lock.mjs";

const LOCK_URL = new URL("./heavy_lock.mjs", import.meta.url).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const setup = () => {
  const home = mkdtempSync(join(tmpdir(), "heavy-lock-test-"));
  const dir = join(home, ".cache", "hasu-web-reader");
  mkdirSync(dir, { recursive: true });
  return { home, dir, log: join(home, "log"), cleanup: () => rmSync(home, { recursive: true, force: true }) };
};

/** A dummy run: takes the lock, notes when it held it, sleeps `ms` (or, with "held", until `release(label)`; with
 *  "mem", holds 400 MB for 5 s), exits. One at a time (HEAVY_SLOTS_MAX=1) unless `env` says otherwise. */
const run = (ctx, label, ms, { lockUrl = LOCK_URL, pre = "", kind, env = {} } = {}) => {
  const hold = {
    held: `while (!existsSync(${JSON.stringify(join(ctx.home, `release-${label}`))})) await new Promise((r) => setTimeout(r, 50));`,
    mem: "const b = Buffer.alloc(400 * 2 ** 20, 1); await new Promise((r) => setTimeout(r, 5000)); b[0];",
  }[ms] ?? `await new Promise((r) => setTimeout(r, ${ms}));`;
  const code = `import { holdHeavyLock } from ${JSON.stringify(lockUrl)};
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
${pre}
await holdHeavyLock(${JSON.stringify(label)}${kind ? `, { kind: ${JSON.stringify(kind)} }` : ""});
appendFileSync(${JSON.stringify(ctx.log)}, "start ${label} " + Date.now() + "\\n");
${hold}
appendFileSync(${JSON.stringify(ctx.log)}, "end ${label} " + Date.now() + "\\n");`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, HOME: ctx.home, CI: "", HEAVY_LOCK: "", HEAVY_SLOTS_MAX: "1", HEAVY_TEST_HEADROOM: "", ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderrText = "";
  child.stderr.on("data", (d) => (child.stderrText += d));
  child.done = new Promise((r) => child.on("exit", r));
  return child;
};

const release = (ctx, label) => writeFileSync(join(ctx.home, `release-${label}`), "");

const waitFor = async (pred, what, ms = 15000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
};
/** The lock file goes with the last holder, or within 2 s from its watchdog when two leaving at once left it naming one
 *  of them (#618). */
const lockGone = (ctx) => waitFor(() => !existsSync(join(ctx.dir, "heavy-browser.lock")), "the lock file to go", 5000);
const events = (ctx) => (existsSync(ctx.log) ? readFileSync(ctx.log, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split(" ")) : []);
const started = (ctx, label) => events(ctx).some(([e, l]) => e === "start" && l === label);
const order = (ctx) => events(ctx).filter(([e]) => e === "start").map(([, l]) => l);

/** Fails when two runs held the lock at once. */
const assertOneAtATime = (ctx) => {
  let holding = null;
  for (const [e, l] of events(ctx)) {
    if (e === "start") {
      assert.equal(holding, null, `${l} started while ${holding} held the lock`);
      holding = l;
    } else holding = null;
  }
};

test("waiters get the lock in the order they came", async () => {
  const ctx = setup();
  try {
    const h = run(ctx, "holder", "held");
    await waitFor(() => started(ctx, "holder"), "holder");
    const waiters = [];
    for (const label of ["w1", "w2", "w3", "w4"]) {
      const w = run(ctx, label, 300);
      await waitFor(() => w.stderrText.includes("in line"), `${label} to queue`);
      waiters.push(w);
    }
    assert.match(waiters[3].stderrText, /#4 in line .*behind w1 .*; w2 .*; w3 /);
    release(ctx, "holder");
    await Promise.all([h.done, ...waiters.map((w) => w.done)]);
    assert.deepEqual(order(ctx), ["holder", "w1", "w2", "w3", "w4"]);
    assertOneAtATime(ctx);
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-queue")), []);
    await lockGone(ctx);
  } finally {
    ctx.cleanup();
  }
});

test("a SIGKILLed waiter's ticket is cleared and the line moves on", async () => {
  const ctx = setup();
  try {
    const h = run(ctx, "holder", "held");
    await waitFor(() => started(ctx, "holder"), "holder");
    const w1 = run(ctx, "w1", 200);
    await waitFor(() => w1.stderrText.includes("in line"), "w1 to queue");
    const w2 = run(ctx, "w2", 200);
    await waitFor(() => w2.stderrText.includes("in line"), "w2 to queue");
    const w3 = run(ctx, "w3", 200);
    await waitFor(() => w3.stderrText.includes("#3 in line"), "w3 to queue");
    w1.kill("SIGKILL");
    await w1.done;
    await waitFor(() => w3.stderrText.includes("#2 in line"), "w3 to move up");
    release(ctx, "holder");
    await Promise.all([h.done, w2.done, w3.done]);
    assert.deepEqual(order(ctx), ["holder", "w2", "w3"]);
    assertOneAtATime(ctx);
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-queue")), []);
  } finally {
    ctx.cleanup();
  }
});

test("a SIGKILLed holder's lock, an empty lock file and reused pids' tickets are taken over", async () => {
  const ctx = setup();
  try {
    const h = run(ctx, "holder", "held");
    await waitFor(() => started(ctx, "holder"), "holder");
    const w1 = run(ctx, "w1", 200);
    await waitFor(() => w1.stderrText.includes("in line"), "w1 to queue");
    h.kill("SIGKILL");
    await h.done;
    await w1.done;
    assert.deepEqual(order(ctx), ["holder", "w1"]);

    // a lock file that never got its contents (its writer killed between creating and writing it)
    const lock = join(ctx.dir, "heavy-browser.lock");
    writeFileSync(lock, "");
    const old = new Date(Date.now() - 20000);
    utimesSync(lock, old, old);
    // a ticket whose pid is alive but another process's (this test runner's, with another start time)
    writeFileSync(join(ctx.dir, "heavy-queue", `000001-${process.pid}.json`), JSON.stringify({ pid: process.pid, started: "Thu Jan  1 00:00:00 1970", what: "gone" }));
    const w2 = run(ctx, "w2", 200);
    await w2.done;
    assert.deepEqual(order(ctx), ["holder", "w1", "w2"]);

    // a ticket left by a gone process whose pid is now the new waiter's own
    const queue = JSON.stringify(join(ctx.dir, "heavy-queue"));
    const ghost = `mkdirSync(${queue}, { recursive: true });
writeFileSync(${queue} + "/000007-" + process.pid + ".json", JSON.stringify({ pid: process.pid, started: "Thu Jan  1 00:00:00 1970", what: "ghost" }));`;
    const w3 = run(ctx, "w3", 200, { pre: ghost });
    await w3.done;
    assert.deepEqual(order(ctx), ["holder", "w1", "w2", "w3"]);
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-queue")), []);
  } finally {
    ctx.cleanup();
  }
});

/** Fails when a copy from before the slots (labels starting "old") held the lock beside anyone. */
const assertOldAlone = (ctx) => {
  const holding = new Set();
  for (const [e, l] of events(ctx)) {
    if (e === "start") {
      assert.ok(!holding.size || (!l.startsWith("old") && ![...holding].some((h) => h.startsWith("old"))), `${l} started while ${[...holding]} held it`);
      holding.add(l);
    } else holding.delete(l);
  }
};

/** Env for runs that share the Mac: injected headroom (plenty unless `headroom` says otherwise). */
const sharing = (ctx, headroom = {}) => {
  const file = join(ctx.home, "headroom.json");
  writeFileSync(file, JSON.stringify({ availableGb: 40, pressure: 1, discharging: false, thermal: "", ...headroom }));
  return { HEAVY_SLOTS_MAX: "", HEAVY_TEST_HEADROOM: file };
};
const overlapped = (ctx, a, b) => {
  const at = (e, l) => Number(events(ctx).find(([x, y]) => x === e && y === l)?.[2]);
  return at("start", b) < at("end", a) && at("start", a) < at("end", b);
};

test("with headroom, runs share the Mac, in the order they came", async () => {
  const ctx = setup();
  try {
    const env = sharing(ctx);
    const h = run(ctx, "holder", "held", { env });
    await waitFor(() => started(ctx, "holder"), "holder");
    const w1 = run(ctx, "w1", "held", { env });
    await waitFor(() => started(ctx, "w1"), "w1 beside the holder");
    assert.match(w1.stderrText, /started beside holder/);
    const w2 = run(ctx, "w2", 300, { env });
    await w2.done;
    release(ctx, "holder");
    release(ctx, "w1");
    await Promise.all([h.done, w1.done]);
    assert.deepEqual(order(ctx), ["holder", "w1", "w2"]);
    assert.ok(overlapped(ctx, "holder", "w2"));
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-slots")), []);
    await lockGone(ctx);
  } finally {
    ctx.cleanup();
  }
});

test("short of memory the first in line says why and waits, and nobody passes it", async () => {
  const ctx = setup();
  try {
    // 10 GB less the holder's 3 to come (3 GB by default, 0 so far) and the 4 GB reserve: 3 GB, and w1 needs 4
    const env = sharing(ctx, { availableGb: 10 });
    writeFileSync(join(ctx.dir, "heavy-history.json"), JSON.stringify({ w1: [{ gb: 4 }], w2: [{ gb: 0.5 }] }));
    const h = run(ctx, "holder", "held", { env });
    await waitFor(() => started(ctx, "holder"), "holder");
    const w1 = run(ctx, "w1", 200, { env });
    await waitFor(() => w1.stderrText.includes("first in line"), "w1 to queue");
    assert.match(w1.stderrText, /1 running: holder .*; w1 needs ~4 GB, 3 GB free beyond the reserve/);
    const w2 = run(ctx, "w2", 200, { env });
    await waitFor(() => w2.stderrText.includes("#2 in line"), "w2 to queue");
    await sleep(1000);
    assert.deepEqual(order(ctx), ["holder"]);
    release(ctx, "holder");
    await Promise.all([h.done, w1.done, w2.done]);
    assert.deepEqual(order(ctx), ["holder", "w1", "w2"]);
  } finally {
    ctx.cleanup();
  }
});

test("at memory pressure 2 runs share the Mac only at the free memory floor or above", async () => {
  const ctx = setup();
  try {
    const env = sharing(ctx, { pressure: 2, freePct: 18 });
    const h = run(ctx, "holder", "held", { env });
    await waitFor(() => started(ctx, "holder"), "holder");
    const w1 = run(ctx, "w1", 200, { env });
    await waitFor(() => w1.stderrText.includes("first in line"), "w1 to queue");
    assert.match(w1.stderrText, /; memory pressure is 2 with 18% free \(needs 25%\)/);
    writeFileSync(env.HEAVY_TEST_HEADROOM, JSON.stringify({ availableGb: 40, pressure: 2, freePct: 46, discharging: false, thermal: "" }));
    await w1.done;
    assert.match(w1.stderrText, /started beside holder .*memory pressure is 2 with 46% free \(needs 25%\)\)/);
    release(ctx, "holder");
    await h.done;
    assert.ok(overlapped(ctx, "holder", "w1"));
  } finally {
    ctx.cleanup();
  }
});

test("an exclusive run waits until it's alone, and those behind it wait for it", async () => {
  const ctx = setup();
  try {
    const env = sharing(ctx);
    const h = run(ctx, "holder", "held", { env });
    await waitFor(() => started(ctx, "holder"), "holder");
    const ex = run(ctx, "ex", "held", { env, kind: "exclusive" });
    await waitFor(() => ex.stderrText.includes("ex runs alone"), "ex to queue");
    const w = run(ctx, "w", 200, { env });
    await waitFor(() => w.stderrText.includes("#2 in line"), "w to queue");
    await sleep(1000);
    assert.deepEqual(order(ctx), ["holder"]);
    release(ctx, "holder");
    await waitFor(() => started(ctx, "ex"), "ex");
    await sleep(1000);
    assert.deepEqual(order(ctx), ["holder", "ex"]);
    release(ctx, "ex");
    await Promise.all([h.done, ex.done, w.done]);
    assert.deepEqual(order(ctx), ["holder", "ex", "w"]);
    assertOneAtATime(ctx);
  } finally {
    ctx.cleanup();
  }
});

test("a Unity waiting for a Unity is passed, in order, but a waiting exclusive isn't", async () => {
  const ctx = setup();
  try {
    const env = sharing(ctx);
    const u1 = run(ctx, "u1", "held", { env, kind: "unity" });
    await waitFor(() => started(ctx, "u1"), "u1");
    const u2 = run(ctx, "u2", "held", { env, kind: "unity" });
    await waitFor(() => u2.stderrText.includes("1 Unity at a time"), "u2 to queue");
    const b1 = run(ctx, "b1", "held", { env });
    await waitFor(() => started(ctx, "b1"), "b1 past u2");
    assert.match(b1.stderrText, /started beside u1 .*ahead of u2 \(waiting for a Unity to end\)/);
    const ex = run(ctx, "ex", "held", { env, kind: "exclusive" });
    await waitFor(() => ex.stderrText.includes("ex runs alone"), "ex to queue");
    const b2 = run(ctx, "b2", 200, { env });
    await waitFor(() => b2.stderrText.includes("#3 in line"), "b2 to queue behind ex");
    await sleep(1000);
    assert.deepEqual(order(ctx), ["u1", "b1"]);
    release(ctx, "u1");
    await waitFor(() => started(ctx, "u2"), "u2 once u1 is done");
    release(ctx, "b1");
    release(ctx, "u2");
    await waitFor(() => started(ctx, "ex"), "ex once they're done");
    await sleep(1000);
    assert.deepEqual(order(ctx), ["u1", "b1", "u2", "ex"]);
    release(ctx, "ex");
    await Promise.all([u1.done, u2.done, b1.done, ex.done, b2.done]);
    assert.deepEqual(order(ctx), ["u1", "b1", "u2", "ex", "b2"]);
    const at = (e, l) => Number(events(ctx).find(([x, y]) => x === e && y === l)?.[2]);
    assert.ok(["u1", "b1", "u2"].every((l) => at("end", l) <= at("start", "ex")) && at("end", "ex") <= at("start", "b2"), "ex ran alone");
  } finally {
    ctx.cleanup();
  }
});

test("the lock file is handed to a holder still there, and goes with the last", async () => {
  const ctx = setup();
  try {
    const env = sharing(ctx);
    const lock = join(ctx.dir, "heavy-browser.lock");
    const holder = () => JSON.parse(readFileSync(lock, "utf8")).what;
    const a = run(ctx, "a", "held", { env });
    await waitFor(() => started(ctx, "a"), "a");
    const b = run(ctx, "b", "held", { env });
    await waitFor(() => started(ctx, "b"), "b");
    assert.equal(holder(), "a");
    release(ctx, "a");
    await a.done;
    assert.equal(holder(), "b");
    release(ctx, "b");
    await b.done;
    await lockGone(ctx);
  } finally {
    ctx.cleanup();
  }
});

test("a run's peak memory goes in the history", async () => {
  const ctx = setup();
  try {
    const r = run(ctx, "hog.mjs --flag", "mem", { env: { HEAVY_MIN_RECORDED_S: "1" } });
    await r.done;
    const file = join(ctx.dir, "heavy-history.json");
    await waitFor(() => existsSync(file), "the watchdog to record the run", 10000);
    const [entry, ...more] = JSON.parse(readFileSync(file, "utf8"))["hog.mjs"];
    assert.equal(more.length, 0);
    assert.ok(entry.gb > 0.38 && entry.gb < 1.2, `gb ${entry.gb}`);
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-slots")), []);
  } finally {
    ctx.cleanup();
  }
});

test("decide(): who takes a slot beside the holders", () => {
  const plenty = { availableGb: 20, rss: {}, pressure: 1, discharging: false, thermal: "" };
  const browser = { what: "story_capture.mjs", kind: "browser", key: "story_capture.mjs" };
  const holder = (kind = "browser", gb = 3, pid = 100) => ({ what: `${kind} job`, kind, pid, gb });
  const ask = (over = {}) => decide({ me: browser, holders: [holder()], needGb: 3, headroom: () => plenty, env: {}, ...over });
  const why = (over, headroom) => ask({ ...over, ...(headroom && { headroom: () => ({ ...plenty, ...headroom }) }) }).why;

  assert.equal(ask({ holders: [] }).ok, true);
  assert.equal(ask().ok, true);
  // 20 GB less the holder's 3 to come and the 4 GB reserve
  assert.match(why({ needGb: 14 }), /story_capture\.mjs needs ~14 GB, 13 GB free beyond the reserve/);
  assert.equal(ask({ needGb: 13 }).ok, true);
  // what a holder has taken already is out of the available memory: only the rest of its expected peak is kept back
  assert.equal(ask({ needGb: 14, headroom: () => ({ ...plenty, rss: { 100: 2 } }) }).ok, true);
  assert.match(why({ needGb: 15.5 }, { rss: { 100: 2 } }), /15 GB free/);
  assert.match(why({ needGb: 16.5 }, { rss: { 100: 5 } }), /16 GB free/);
  assert.match(why({ holders: [holder(), holder("unity", 6, 101)], needGb: 8 }), /needs ~8 GB, 7 GB free/);
  assert.equal(ask({ needGb: 12, env: { HEAVY_RESERVE_GB: "5" } }).ok, true);
  assert.equal(ask({ needGb: 12.5, env: { HEAVY_RESERVE_GB: "5" } }).ok, false);
  assert.match(why({ holders: [holder("exclusive")] }), /exclusive job runs alone/);
  assert.match(why({ me: { ...browser, kind: "exclusive" } }), /story_capture\.mjs runs alone/);
  assert.match(why({ me: { ...browser, kind: "unity" }, holders: [holder("unity")] }), /1 Unity at a time/);
  assert.equal(ask({ me: { ...browser, kind: "unity" }, holders: [holder("unity")], env: { HEAVY_UNITY_MAX: "2" } }).ok, true);
  assert.match(why({ env: { HEAVY_SLOTS_MAX: "1" } }), /HEAVY_SLOTS_MAX is 1/);
  // pressure 2 (warning) admits while the free memory is at the floor (HEAVY_MIN_FREE_MEM_PCT, 25) or above, and says so
  assert.equal(ask({ headroom: () => ({ ...plenty, pressure: 2, freePct: 46 }) }).ok, true);
  assert.match(why({}, { pressure: 2, freePct: 46 }), /; memory pressure is 2 with 46% free \(needs 25%\)$/);
  assert.equal(ask({ headroom: () => ({ ...plenty, pressure: 2, freePct: 25 }) }).ok, true);
  assert.equal(ask({ headroom: () => ({ ...plenty, pressure: 2, freePct: 18 }) }).ok, false);
  assert.equal(why({}, { pressure: 2, freePct: 18 }), "memory pressure is 2 with 18% free (needs 25%)");
  assert.match(why({}, { pressure: 2 }), /memory pressure is 2 and the free memory % can't be read/);
  assert.match(why({}, { pressure: 2, freePct: null }), /can't be read/);
  assert.equal(ask({ headroom: () => ({ ...plenty, pressure: 2, freePct: 18 }), env: { HEAVY_MIN_FREE_MEM_PCT: "15" } }).ok, true);
  assert.match(why({ env: { HEAVY_MIN_FREE_MEM_PCT: "50" } }, { pressure: 2, freePct: 46 }), /46% free \(needs 50%\)/);
  assert.equal(ask({ headroom: () => ({ ...plenty, pressure: 2, freePct: 46 }), env: { HEAVY_MIN_FREE_MEM_PCT: "25%" } }).ok, false);
  // short of memory at pressure 2 says only that
  assert.doesNotMatch(why({ needGb: 14 }, { pressure: 2, freePct: 46 }), /pressure/);
  // pressure 4 (critical) or an unreadable one refuses, whatever is free; pressure 1 doesn't look at it
  assert.match(why({}, { pressure: 4, freePct: 60 }), /^memory pressure is 4$/);
  assert.match(why({}, { pressure: null, freePct: 60 }), /can't read memory pressure/);
  assert.equal(ask({ headroom: () => ({ ...plenty, freePct: null }) }).ok, true);
  assert.match(why({}, { discharging: true }), /discharging/);
  assert.match(why({}, { thermal: "CPU_Speed_Limit = 80" }), /thermal: CPU_Speed_Limit = 80/);
  assert.match(why({}, { thermal: null }), /can't read the thermal state/);
  assert.match(why({}, { availableGb: null }), /can't read the free memory/);
  // headroom isn't read when a cheaper rule already says no
  assert.equal(ask({ holders: [holder("exclusive")], headroom: () => assert.fail("read") }).ok, false);
  assert.equal(ask({ me: { ...browser, kind: "unity" }, holders: [holder("unity")], headroom: () => assert.fail("read") }).ok, false);
});

test("capped(): only a Unity waiting for a Unity is passed", () => {
  const unity = { kind: "unity" };
  const browser = { kind: "browser" };
  assert.equal(capped("unity", [unity], {}), true);
  assert.equal(capped("unity", [browser], {}), false);
  assert.equal(capped("unity", [unity], { HEAVY_UNITY_MAX: "2" }), false);
  assert.equal(capped("unity", [], {}), false);
  assert.equal(capped("browser", [unity], {}), false);
  assert.equal(capped("exclusive", [unity], {}), false);
  assert.equal(capped(null, [unity], {}), false);
});

test("expected memory: the largest of the last 10 runs, or the kind's default", () => {
  const runs = (...gb) => ({ "smoke.mjs": gb.map((g) => ({ gb: g })) });
  assert.equal(expectedGb({}, "smoke.mjs", "browser"), 3);
  assert.equal(expectedGb({}, "Unity", "unity"), 6);
  assert.equal(expectedGb(runs(1.5, 2.5, 2), "smoke.mjs", "browser"), 2.5);
  assert.equal(expectedGb(runs(9, 9, 9, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1), "smoke.mjs", "browser"), 1);
  // runs recorded before the memory (CPU only) don't count
  assert.equal(expectedGb({ "smoke.mjs": [{ cores: 4 }, { cores: 2 }] }, "smoke.mjs", "browser"), 3);
  assert.equal(expectedGb({ "smoke.mjs": [{ cores: 4 }, { gb: 1.2 }] }, "smoke.mjs", "browser"), 1.2);
  assert.equal(keyOf("Unity -runTests -testFilter X"), "Unity");
  assert.equal(keyOf("recon_render_server 8765"), "recon_render_server");
  assert.equal(keyOf(undefined), "?");
});

test("available memory from vm_stat", () => {
  const text = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     9371.
Pages active:                                1615421.
Pages inactive:                              1614066.
Pages speculative:                              1283.
Pages throttled:                                   0.
Pages wired down:                             693786.
Pages purgeable:                               16012.
`;
  assert.equal(availableGb(text).toFixed(2), (((9371 + 1283 + 1614066) * 16384) / 1024 ** 3).toFixed(2));
  assert.equal(availableGb(null), null);
  assert.equal(availableGb("Pages free: 1."), null);
});

test("thermal warnings from pmset -g therm", () => {
  const none = "Note: No thermal warning level has been recorded\nNote: No performance warning level has been recorded\nNote: No CPU power status has been recorded\n";
  assert.equal(thermalWarnings(none), "");
  assert.equal(thermalWarnings("Thermal Warning Level = 0\n CPU_Speed_Limit \t= 100\n CPU_Available_CPUs \t= 18\n"), "");
  assert.equal(thermalWarnings("Thermal Warning Level = 2\n"), "Thermal Warning Level = 2");
  assert.equal(thermalWarnings(" CPU_Speed_Limit \t= 80\n"), "CPU_Speed_Limit \t= 80");
  assert.equal(thermalWarnings(null), null);
});

test("a copy from before the queue or the slots (lock file only) never holds it beside anyone", async (t) => {
  // OLD_HEAVY_LOCK=path/to/old/heavy_lock.mjs; skipped without one (git show a7824191:scripts/heavy_lock.mjs, from
  // before the queue, or 3fcc347b:scripts/heavy_lock.mjs, the queue before the slots)
  const oldPath = process.env.OLD_HEAVY_LOCK;
  if (!oldPath) return t.skip("set OLD_HEAVY_LOCK to a copy of the old heavy_lock.mjs");
  const oldUrl = pathToFileURL(resolve(oldPath)).href;
  const ctx = setup();
  try {
    const env = sharing(ctx);
    const runs = [];
    for (let i = 0; i < 6; i++) {
      runs.push(run(ctx, `new${i}a`, 800, { env }), run(ctx, `new${i}b`, 800, { env }), run(ctx, `old${i}`, 400, { lockUrl: oldUrl }));
      await sleep(150);
    }
    await Promise.all(runs.map((r) => r.done));
    t.diagnostic(`order: ${order(ctx).join(" ")}`);
    assert.equal(order(ctx).length, 18);
    assertOldAlone(ctx);
  } finally {
    ctx.cleanup();
  }
});

// heavy_lock.mjs with dummy holders that sleep (no Chrome), each in a HOME of its own so the Mac's real lock is never
// touched: first come first served, a SIGKILLed waiter's ticket cleared, a SIGKILLed holder's lock taken over, runs
// sharing the Mac when the (injected) headroom fits, an exclusive run alone, the lock file handed between holders, the
// CPU history, decide()'s rules, and nobody holding it at once with a copy from before the queue or the slots (lock file
// only). node --test scripts/heavy_lock.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, expectedCost, keyOf, thermalWarnings } from "./heavy_lock.mjs";

const LOCK_URL = new URL("./heavy_lock.mjs", import.meta.url).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const setup = () => {
  const home = mkdtempSync(join(tmpdir(), "heavy-lock-test-"));
  const dir = join(home, ".cache", "hasu-web-reader");
  mkdirSync(dir, { recursive: true });
  return { home, dir, log: join(home, "log"), cleanup: () => rmSync(home, { recursive: true, force: true }) };
};

/** A dummy run: takes the lock, notes when it held it, sleeps `ms` (or, with "held", until `release(label)`; with
 *  "spin", keeps a core busy for 5 s), exits. One at a time (HEAVY_SLOTS_MAX=1) unless `env` says otherwise. */
const run = (ctx, label, ms, { lockUrl = LOCK_URL, pre = "", kind, env = {} } = {}) => {
  const hold = {
    held: `while (!existsSync(${JSON.stringify(join(ctx.home, `release-${label}`))})) await new Promise((r) => setTimeout(r, 50));`,
    spin: "for (const t = Date.now(); Date.now() - t < 5000; );",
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
    assert.equal(existsSync(join(ctx.dir, "heavy-browser.lock")), false);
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

/** Env for runs that share the Mac: injected headroom (plenty unless `headroom` says otherwise) and no waits. */
const sharing = (ctx, headroom = {}) => {
  const file = join(ctx.home, "headroom.json");
  writeFileSync(file, JSON.stringify({ freeCores: 16, gpu: 10, pressure: 1, discharging: false, thermal: "", ...headroom }));
  return { HEAVY_SLOTS_MAX: "", HEAVY_TEST_HEADROOM: file, HEAVY_MIN_HOLD_S: "0", HEAVY_ADMIT_GAP_S: "0" };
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
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-slots")), [".admitted"]);
    assert.equal(existsSync(join(ctx.dir, "heavy-browser.lock")), false);
  } finally {
    ctx.cleanup();
  }
});

test("without headroom the first in line says why and waits", async () => {
  const ctx = setup();
  try {
    const env = sharing(ctx, { freeCores: 5 });
    const h = run(ctx, "holder", "held", { env });
    await waitFor(() => started(ctx, "holder"), "holder");
    const w1 = run(ctx, "w1", 200, { env });
    await waitFor(() => w1.stderrText.includes("first in line"), "w1 to queue");
    assert.match(w1.stderrText, /1 running: holder .*; w1 needs ~4 cores, 3 free beyond the reserve/);
    release(ctx, "holder");
    await Promise.all([h.done, w1.done]);
    assertOneAtATime(ctx);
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
    assert.equal(existsSync(lock), false);
  } finally {
    ctx.cleanup();
  }
});

test("a run's CPU goes in the history", async () => {
  const ctx = setup();
  try {
    const r = run(ctx, "spinner.mjs --flag", "spin", { env: { HEAVY_MIN_RECORDED_S: "1" } });
    await r.done;
    const file = join(ctx.dir, "heavy-history.json");
    await waitFor(() => existsSync(file), "the watchdog to record the run", 10000);
    const [entry, ...more] = JSON.parse(readFileSync(file, "utf8"))["spinner.mjs"];
    assert.equal(more.length, 0);
    assert.ok(entry.cores > 0.5 && entry.cores < 1.5, `cores ${entry.cores}`);
    assert.deepEqual(readdirSync(join(ctx.dir, "heavy-slots")), [".admitted"]);
  } finally {
    ctx.cleanup();
  }
});

test("decide(): who takes a slot beside the holders", () => {
  const now = 1_000_000_000;
  const plenty = { freeCores: 12, gpu: 20, pressure: 1, discharging: false, thermal: "" };
  const browser = { what: "story_capture.mjs", kind: "browser", key: "story_capture.mjs" };
  const holder = (kind = "browser", ago = 120) => ({ what: `${kind} job`, kind, sinceMs: now - ago * 1000 });
  const ask = (over = {}) =>
    decide({ me: browser, holders: [holder()], cost: 4, headroom: () => plenty, lastAdmit: now - 120_000, now, env: {}, ...over });
  const why = (over, headroom) => ask({ ...over, ...(headroom && { headroom: () => ({ ...plenty, ...headroom }) }) }).why;

  assert.equal(ask({ holders: [] }).ok, true);
  assert.equal(ask().ok, true);
  assert.match(why({ cost: 11 }), /story_capture\.mjs needs ~11 cores, 10 free beyond the reserve/);
  assert.equal(ask({ cost: 9, env: { HEAVY_RESERVE_CORES: "3" } }).ok, true);
  assert.equal(ask({ cost: 10, env: { HEAVY_RESERVE_CORES: "3" } }).ok, false);
  assert.match(why({ holders: [holder("browser", 30)] }), /the newest started 30 s ago/);
  assert.match(why({ lastAdmit: now - 20_000 }), /the last start was 20 s ago/);
  assert.match(why({ holders: [holder("exclusive")] }), /exclusive job runs alone/);
  assert.match(why({ me: { ...browser, kind: "exclusive" } }), /story_capture\.mjs runs alone/);
  assert.match(why({ me: { ...browser, kind: "unity" }, holders: [holder("unity")] }), /1 Unity at a time/);
  assert.equal(ask({ me: { ...browser, kind: "unity" }, holders: [holder("unity")], env: { HEAVY_UNITY_MAX: "2" } }).ok, true);
  assert.match(why({ env: { HEAVY_SLOTS_MAX: "1" } }), /HEAVY_SLOTS_MAX is 1/);
  assert.match(why({}, { gpu: 61 }), /GPU is 61% busy/);
  assert.match(why({}, { gpu: null }), /can't read the GPU/);
  assert.match(why({}, { pressure: 2 }), /memory pressure is 2/);
  assert.match(why({}, { discharging: true }), /discharging/);
  assert.match(why({}, { thermal: "CPU_Speed_Limit = 80" }), /thermal: CPU_Speed_Limit = 80/);
  assert.match(why({}, { thermal: null }), /can't read the thermal state/);
  assert.match(why({}, { freeCores: null }), /measuring the free CPU/);
  // headroom isn't read when a cheaper rule already says no
  assert.equal(ask({ holders: [holder("exclusive")], headroom: () => assert.fail("read") }).ok, false);
});

test("expected cost: the median of the last 10 runs, or the kind's default", () => {
  const runs = (...cores) => ({ "smoke.mjs": cores.map((c) => ({ cores: c })) });
  assert.equal(expectedCost({}, "smoke.mjs", "browser"), 4);
  assert.equal(expectedCost({}, "Unity", "unity"), 10);
  assert.equal(expectedCost(runs(3, 1, 2), "smoke.mjs", "browser"), 2);
  assert.equal(expectedCost(runs(1, 2, 3, 4), "smoke.mjs", "browser"), 2.5);
  assert.equal(expectedCost(runs(100, 100, 100, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1), "smoke.mjs", "browser"), 1);
  assert.equal(keyOf("Unity -runTests -testFilter X"), "Unity");
  assert.equal(keyOf("recon_render_server 8765"), "recon_render_server");
  assert.equal(keyOf(undefined), "?");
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

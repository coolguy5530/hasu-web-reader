// heavy_lock.mjs's queue with dummy holders that sleep (no Chrome), each in a HOME of its own so the Mac's real lock is
// never touched: first come first served, a SIGKILLed waiter's ticket cleared, a SIGKILLed holder's lock taken over,
// and nobody holding it at once with a copy from before the queue (lock file only). node --test scripts/heavy_lock.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const LOCK_URL = new URL("./heavy_lock.mjs", import.meta.url).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const setup = () => {
  const home = mkdtempSync(join(tmpdir(), "heavy-lock-test-"));
  const dir = join(home, ".cache", "hasu-web-reader");
  mkdirSync(dir, { recursive: true });
  return { home, dir, log: join(home, "log"), cleanup: () => rmSync(home, { recursive: true, force: true }) };
};

/** A dummy run: takes the lock, notes when it held it, sleeps `ms` (or, with "held", until `release(label)`), exits. */
const run = (ctx, label, ms, { lockUrl = LOCK_URL, pre = "" } = {}) => {
  const code = `import { holdHeavyLock } from ${JSON.stringify(lockUrl)};
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
${pre}
await holdHeavyLock(${JSON.stringify(label)});
appendFileSync(${JSON.stringify(ctx.log)}, "start ${label} " + Date.now() + "\\n");
${ms === "held" ? `while (!existsSync(${JSON.stringify(join(ctx.home, `release-${label}`))})) await new Promise((r) => setTimeout(r, 50));` : `await new Promise((r) => setTimeout(r, ${ms}));`}
appendFileSync(${JSON.stringify(ctx.log)}, "end ${label} " + Date.now() + "\\n");`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, HOME: ctx.home, CI: "", HEAVY_LOCK: "" },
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

test("a copy from before the queue (lock file only) never holds it at the same time", async (t) => {
  // OLD_HEAVY_LOCK=path/to/old/heavy_lock.mjs; skipped without one (git show a7824191:scripts/heavy_lock.mjs)
  const oldPath = process.env.OLD_HEAVY_LOCK;
  if (!oldPath) return t.skip("set OLD_HEAVY_LOCK to a copy of the old heavy_lock.mjs");
  const oldUrl = pathToFileURL(resolve(oldPath)).href;
  const ctx = setup();
  try {
    const runs = [];
    for (let i = 0; i < 6; i++) {
      runs.push(run(ctx, `new${i}`, 400), run(ctx, `old${i}`, 400, { lockUrl: oldUrl }));
      await sleep(150);
    }
    await Promise.all(runs.map((r) => r.done));
    t.diagnostic(`order: ${order(ctx).join(" ")}`);
    assert.equal(order(ctx).length, 12);
    assertOneAtATime(ctx);
  } finally {
    ctx.cleanup();
  }
});

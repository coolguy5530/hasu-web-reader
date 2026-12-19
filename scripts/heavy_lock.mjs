// One heavy headless browser at a time on this Mac, across every session and worktree, and none left behind. Several
// agents each running a headless Chrome with WebGL (captures, smoke runs, story loads) kept the Mac drawing ~55 W on a
// 60 W charger (2026-12-19), so the battery ran down and the CPU throttled; one Chrome a SIGKILLed capture left behind
// drew ~36% CPU for 15 h. A script that starts one calls holdHeavyLock() first:
// - it takes ~/.cache/hasu-web-reader/heavy-browser.lock, or waits for whoever holds it. The lock goes with the
//   process (any exit). A holder that's gone (SIGKILL; its pid dead or now another process's) or a lock file that
//   never got its contents is taken over. HEAVY_LOCK=0 skips the wait.
// - a detached watchdog notes the script's child processes every 2 s and kills them once the script is gone, however
//   it went: Playwright's Chrome outlives a SIGKILLed node (checked 2026-12-19), and so would a server it started.
// CI does neither.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DIR = join(homedir(), ".cache", "hasu-web-reader");
const LOCK = join(DIR, "heavy-browser.lock");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let held = false;

/** When `pid` started, as ps prints it, or null when there's no such process. */
const startedAt = (pid) => {
  try {
    return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
};

const readHolder = () => {
  try {
    return JSON.parse(readFileSync(LOCK, "utf8"));
  } catch {
    return null; // gone, or empty: a holder between creating it and writing it
  }
};

/** Whether the lock file is a leftover: its holder gone, or it never got its contents. */
const stale = (holder) => {
  if (!holder) {
    try {
      return Date.now() - statSync(LOCK).mtimeMs > 10000; // a holder writes it within milliseconds
    } catch {
      return false; // gone already
    }
  }
  return startedAt(holder.pid) !== holder.started;
};

const startWatchdog = () => {
  const script = `p=${process.pid}; kids=""
while kill -0 "$p" 2>/dev/null; do kids=$(pgrep -P "$p" | grep -vx "$$"); sleep 2; done
[ -n "$kids" ] && kill $kids 2>/dev/null; exit 0`;
  spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" }).unref();
};

/** Waits (up to HEAVY_LOCK_WAIT_MIN minutes, default 30) until this process holds the lock. `what` names the run. */
export async function holdHeavyLock(what) {
  if (held || process.env.CI) return;
  held = true;
  startWatchdog();
  if (process.env.HEAVY_LOCK === "0") return;
  mkdirSync(DIR, { recursive: true });
  const me = { pid: process.pid, started: startedAt(process.pid), what, cwd: process.cwd(), since: new Date().toISOString() };
  const waitMs = Number(process.env.HEAVY_LOCK_WAIT_MIN ?? 30) * 60000;
  const t0 = Date.now();
  let told = false;
  for (;;) {
    try {
      const fd = openSync(LOCK, "wx");
      writeSync(fd, JSON.stringify(me));
      closeSync(fd);
      // a waiter that read the last holder's lock as stale just before this could still delete this one: look again
      // once that moment has passed, and wait on whoever holds it if it isn't still ours
      await sleep(300);
      if (readHolder()?.pid === process.pid) {
        process.on("exit", () => {
          if (readHolder()?.pid === process.pid) try { unlinkSync(LOCK); } catch {}
        });
        return;
      }
      continue;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    const holder = readHolder();
    // (read again after the check, which takes a ps: someone may have taken it over meanwhile)
    if (stale(holder) && readHolder()?.pid === holder?.pid) {
      try { unlinkSync(LOCK); } catch {}
      continue;
    }
    if (!told && holder) {
      console.warn(`waiting for another headless browser to finish: ${holder.what} (pid ${holder.pid}, ${holder.cwd}, since ${holder.since}); HEAVY_LOCK=0 skips the wait`);
      told = true;
    }
    if (Date.now() - t0 > waitMs) {
      throw new Error(`gave up waiting ${waitMs / 60000} min for ${LOCK} (${holder ? `${holder.what}, pid ${holder.pid}` : "?"})`);
    }
    await sleep(holder ? 5000 : 200);
  }
}

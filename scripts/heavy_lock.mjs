// One heavy headless browser at a time on this Mac, across every session and worktree, and none left behind. Several
// agents each running a headless Chrome with WebGL (captures, smoke runs, story loads) kept the Mac drawing ~55 W on a
// 60 W charger (2026-12-19), so the battery ran down and the CPU throttled; one Chrome a SIGKILLed capture left behind
// drew ~36% CPU for 15 h. A script that starts one calls holdHeavyLock() first:
// - it takes ~/.cache/hasu-web-reader/heavy-browser.lock, or waits for whoever holds it. The lock goes with the
//   process (any exit). A holder that's gone (SIGKILL; its pid dead or now another process's) or a lock file that
//   never got its contents is taken over. HEAVY_LOCK=0 skips the wait.
// - waiters queue, first come first served: each leaves a ticket in heavy-queue/ (`<n>-<pid>.json`, n one more than
//   the highest ticket there), and only the first in line tries for the lock. Without it whoever polled first won, and a
//   probe waited an hour while another session's back-to-back scripts passed the lock along (2026-12-21). Tickets of
//   gone processes are cleared by the same rules as the lock. Copies from before the queue (other worktrees) don't
//   take tickets and can still jump the line, but they take the same lock file, so two never hold it at once.
// - a detached watchdog notes the script's child processes every 2 s and kills them once the script is gone, however
//   it went: Playwright's Chrome outlives a SIGKILLed node (checked 2026-12-19), and so would a server it started.
// CI does neither. `node scripts/heavy_lock.mjs` prints who holds it and who's waiting.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DIR = join(homedir(), ".cache", "hasu-web-reader");
const LOCK = join(DIR, "heavy-browser.lock");
const QUEUE = join(DIR, "heavy-queue");
const LONG_HOLD_MIN = 20; // the first in line says so when the holder has had it this long
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let held = false;

/** When each of `pids` started, as ps prints it (pid → lstart, missing when there's no such process), or null when
 *  ps itself failed, so nobody is taken for gone on a hiccup. */
const startTimes = (pids) => {
  const out = new Map();
  if (!pids.length) return out;
  let text;
  try {
    text = execFileSync("ps", ["-o", "pid=,lstart=", "-p", [...new Set(pids)].join(",")], { encoding: "utf8" });
  } catch (e) {
    if (typeof e.stdout !== "string") return null;
    text = e.stdout; // procps exits 1 when some pid isn't there
  }
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (m) out.set(Number(m[1]), m[2].trim());
  }
  return out;
};

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null; // gone, or empty: its owner between creating it and writing it
  }
};
const readHolder = () => readJson(LOCK);

/** Whether a lock or ticket file is a leftover: its process gone, or it never got its contents. */
const isStale = (file, rec, starts) => {
  if (!rec) {
    try {
      return Date.now() - statSync(file).mtimeMs > 10000; // its owner writes it within milliseconds
    } catch {
      return false; // gone already
    }
  }
  return starts !== null && starts.get(rec.pid) !== rec.started;
};

const ticketName = (n) => `${String(n).padStart(6, "0")}-${process.pid}.json`;

/** The tickets waiting, in line order. */
const readQueue = () => {
  let names;
  try {
    names = readdirSync(QUEUE);
  } catch {
    return [];
  }
  return names
    .map((name) => name.match(/^(\d+)-(\d+)\.json$/))
    .filter(Boolean)
    .map(([name, n, pid]) => ({ file: join(QUEUE, name), n: Number(n), pid: Number(pid) }))
    .sort((a, b) => a.n - b.n || a.pid - b.pid)
    .map((t) => ({ ...t, rec: readJson(t.file) }));
};

/** Clears gone processes' tickets (and a gone holder's lock, when `lock`); returns the live tickets and the holder. */
const sweep = ({ lock }) => {
  const queue = readQueue();
  const holder = readHolder();
  const starts = startTimes([...queue.map((t) => t.rec?.pid ?? t.pid), ...(holder ? [holder.pid] : [])]);
  const live = [];
  for (const t of queue) {
    // only that pid writes this name, so a stale one can't have been replaced by someone else's
    if (t.pid !== process.pid && isStale(t.file, t.rec, starts)) try { unlinkSync(t.file); } catch {}
    else live.push(t);
  }
  // (read again after the check, which takes a ps: someone may have taken it over meanwhile)
  if (lock && isStale(LOCK, holder, starts) && readHolder()?.pid === holder?.pid) {
    try { unlinkSync(LOCK); } catch {}
    return { live, holder: null };
  }
  return { live, holder };
};

const describe = (r) => (r ? `${r.what ?? "?"} (pid ${r.pid}, ${r.cwd}, since ${r.since})` : "a run just starting");
const minutesSince = (iso) => (Date.now() - Date.parse(iso)) / 60000;
const ordinal = (k) => `${k}${k % 10 === 1 && k % 100 !== 11 ? "st" : k % 10 === 2 && k % 100 !== 12 ? "nd" : k % 10 === 3 && k % 100 !== 13 ? "rd" : "th"}`;

const startWatchdog = () => {
  const script = `p=${process.pid}; kids=""
while kill -0 "$p" 2>/dev/null; do kids=$(pgrep -P "$p" | grep -vx "$$"); sleep 2; done
[ -n "$kids" ] && kill $kids 2>/dev/null; exit 0`;
  spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" }).unref();
};

/** Tries once to create the lock file; true when this process holds it. */
const tryLock = async (me) => {
  try {
    const fd = openSync(LOCK, "wx");
    writeSync(fd, JSON.stringify(me));
    closeSync(fd);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    return false;
  }
  // a waiter that read the last holder's lock as stale just before this could still delete this one: look again
  // once that moment has passed, and wait on whoever holds it if it isn't still ours
  await sleep(300);
  if (readHolder()?.pid !== process.pid) return false;
  process.on("exit", () => {
    if (readHolder()?.pid === process.pid) try { unlinkSync(LOCK); } catch {}
  });
  return true;
};

/** Waits (up to HEAVY_LOCK_WAIT_MIN minutes, default 30) until this process holds the lock. `what` names the run. */
export async function holdHeavyLock(what) {
  if (held || process.env.CI) return;
  held = true;
  startWatchdog();
  if (process.env.HEAVY_LOCK === "0") return;
  mkdirSync(QUEUE, { recursive: true });
  const me = { pid: process.pid, started: startTimes([process.pid])?.get(process.pid) ?? null, what, cwd: process.cwd(), since: new Date().toISOString() };
  const waitMs = Number(process.env.HEAVY_LOCK_WAIT_MIN ?? 30) * 60000;
  const t0 = Date.now();

  // nobody waiting and nobody holding it: take it without a ticket
  if (!readQueue().length && (await tryLock(me))) return;

  const ticket = join(QUEUE, ticketName(Math.max(0, ...readQueue().map((t) => t.n)) + 1));
  const writeTicket = () => {
    const fd = openSync(ticket, "w");
    writeSync(fd, JSON.stringify(me));
    closeSync(fd);
  };
  writeTicket();
  const dropTicket = () => { try { unlinkSync(ticket); } catch {} };
  process.on("exit", dropTicket);

  let said = "";
  let warnedFor = null;
  for (;;) {
    if (!existsSync(ticket)) writeTicket(); // never cleared on purpose, but a missing ticket would lose the place
    const { live, holder } = sweep({ lock: true });
    const mine = live.findIndex((t) => t.file === ticket);
    const ahead = mine < 0 ? live : live.slice(0, mine);
    if (!ahead.length && (await tryLock(me))) {
      dropTicket();
      return;
    }
    // (said again when the line or the holder changes; not in the moment between two holders)
    const now = holder && `${ahead.length ? `${ordinal(ahead.length + 1)} in line for the headless browser, behind ${ahead.map((t) => describe(t.rec)).join("; ")}` : "first in line for the headless browser"}; held by ${describe(holder)}`;
    if (now && now !== said) {
      console.warn(`${now}. HEAVY_LOCK=0 skips the wait`);
      said = now;
    }
    if (!ahead.length && holder?.since && minutesSince(holder.since) > LONG_HOLD_MIN && warnedFor !== holder.pid) {
      console.warn(`${describe(holder)} has held the headless browser for ${Math.round(minutesSince(holder.since))} min`);
      warnedFor = holder.pid;
    }
    if (Date.now() - t0 > waitMs) {
      dropTicket();
      throw new Error(`gave up waiting ${waitMs / 60000} min for ${LOCK} (${holder ? `${holder.what}, pid ${holder.pid}` : "?"})`);
    }
    // the first in line looks often, to beat copies from before the queue (they look every 5 s)
    await sleep(ahead.length ? 1000 : holder ? 500 : 200);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { live, holder } = sweep({ lock: false });
  console.log(holder ? `held by ${describe(holder)}` : existsSync(LOCK) ? "held by a run just starting" : "free");
  live.forEach((t, i) => console.log(`${i + 1}. ${describe(t.rec)}`));
}

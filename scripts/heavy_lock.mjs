// Heavy jobs on this Mac (headless Chrome with WebGL, Unity batch runs) share it through this lock, across every session
// and worktree, as many at once as its free CPU fits, and none left behind. Several headless Chromes drew ~55 W on a 60 W
// charger (2026-12-19), so the battery ran down and the CPU throttled, and the lock ran one job at a time; on 2026-12-26,
// with a 100 W adapter, the Mac sat 45% idle under one Unity while 10-15 jobs waited, some over an hour (#600). A script
// that starts one calls holdHeavyLock(what, { kind }) first:
// - kind "browser" (the default) shares the Mac; "unity" too, but one at a time (HEAVY_UNITY_MAX: Roslyn's compiler
//   servers share a pipe name per install, CS2012, and each Unity takes 3 GB+); "exclusive" runs alone, for anything
//   that measures time, memory or performance. A `what` starting with "Unity" is "unity" when no kind is given.
// - waiters queue, first come first served: each leaves a ticket in heavy-queue/ (`<n>-<pid>.json`, n one more than
//   the highest ticket there), and only the first in line tries for a slot. Without it whoever polled first won, and a
//   probe waited an hour while another session's back-to-back scripts passed the lock along (2026-12-21).
// - a holder has a file in heavy-slots/ (`<pid>.json`). With no slot held, the first in line takes one. With slots held,
//   it takes one when decide() says its expected cost fits: the median CPU (in cores) of that script's last 10 runs
//   (heavy-history.json; 4 for browser, 10 for unity until there's history) within the cores idle over the last 15 s,
//   less HEAVY_RESERVE_CORES (2), the newest holder at it for 90 s and the last start 60 s ago (both peak early), the GPU
//   at most 60% busy, memory pressure normal, the battery not discharging and no thermal warning. HEAVY_SLOTS_MAX caps
//   how many (1 is the old one at a time). Nothing is preempted: when headroom shrinks the lock just stops admitting.
// - heavy-browser.lock exists while any slot is held, handed from holder to holder: copies from before the slots (other
//   worktrees) only look at it, so they wait for it to be free, and one of them holding it is taken as exclusive.
// - files of gone processes (SIGKILL; pid dead or now another process's) or that never got their contents are cleared.
// - a detached watchdog notes the script's processes every 2 s: it records the run's CPU in heavy-history.json, keeps
//   the lock file up, and kills the script's children once it's gone, however it went: Playwright's Chrome outlives a
//   SIGKILLed node (checked 2026-12-19), and so would a server it started.
// HEAVY_LOCK=0 skips the wait; CI does none of it. `node scripts/heavy_lock.mjs` prints holders, the line and the headroom.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = join(homedir(), ".cache", "hasu-web-reader");
const LOCK = join(DIR, "heavy-browser.lock");
const QUEUE = join(DIR, "heavy-queue");
const SLOTS = join(DIR, "heavy-slots");
const ADMITTED = join(SLOTS, ".admitted"); // its mtime: when the last slot was taken
const HISTORY = join(DIR, "heavy-history.json");
const LONG_HOLD_MIN = 20; // the first in line says so when a holder has had it this long
const KINDS = ["browser", "unity", "exclusive"];
const DEFAULT_COST = { browser: 4, unity: 10, exclusive: 0 };
const HISTORY_RUNS = 10;
const CPU_WINDOW_MS = 15000;
const GPU_MAX = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let held = false;

const num = (v, d) => (v === undefined || v === "" ? d : Number(v));
const settings = (env) => ({
  reserve: num(env.HEAVY_RESERVE_CORES, 2),
  unityMax: num(env.HEAVY_UNITY_MAX, 1),
  slotsMax: num(env.HEAVY_SLOTS_MAX, Infinity),
  minHoldMs: num(env.HEAVY_MIN_HOLD_S, 90) * 1000,
  admitGapMs: num(env.HEAVY_ADMIT_GAP_S, 60) * 1000,
  minRecordedSec: num(env.HEAVY_MIN_RECORDED_S, 20), // shorter runs are mostly startup, and aren't recorded
});

/** The history key: `what`'s first word (`story_capture.mjs`, `Unity`). */
export const keyOf = (what) => String(what ?? "").trim().split(/\s+/)[0] || "?";
const kindOf = (what, kind) => {
  const k = kind ?? (/^Unity\b/.test(what ?? "") ? "unity" : "browser");
  if (!KINDS.includes(k)) throw new Error(`heavy_lock: kind ${k} isn't one of ${KINDS.join(", ")}`);
  return k;
};

/** When each of `pids` started, as ps prints it (pid → lstart, missing when there's no such process), or null when
 *  ps itself failed, so nobody is taken for gone on a hiccup: it's asked about this process too, which must be there. */
const startTimes = (pids) => {
  let text;
  try {
    text = execFileSync("ps", ["-o", "pid=,lstart=", "-p", [...new Set([process.pid, ...pids])].join(",")], { encoding: "utf8" });
  } catch (e) {
    text = typeof e.stdout === "string" ? e.stdout : ""; // procps exits 1 when some pid isn't there
  }
  const out = new Map();
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (m) out.set(Number(m[1]), m[2].trim());
  }
  return out.has(process.pid) ? out : null;
};

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null; // gone, or empty: its owner between creating it and writing it
  }
};
const readHolder = () => readJson(LOCK);
/** Replaces `file` in one step (never missing in between). */
const writeAtomic = (file, text) => {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
};

/** Whether a lock, slot or ticket file is a leftover: its process gone, or it never got its contents. */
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
const slotFile = (pid) => join(SLOTS, `${pid}.json`);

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

/** The slot files, oldest first. */
const readSlots = () => {
  let names;
  try {
    names = readdirSync(SLOTS);
  } catch {
    return [];
  }
  return names
    .map((name) => name.match(/^(\d+)\.json$/))
    .filter(Boolean)
    .map(([name, pid]) => ({ file: join(SLOTS, name), pid: Number(pid), rec: readJson(join(SLOTS, name)) }))
    .sort((a, b) => (Date.parse(a.rec?.since) || 0) - (Date.parse(b.rec?.since) || 0));
};

/** Clears gone processes' tickets (all but `mine`) and slots; returns the live tickets in line order, the live slots,
 *  the lock file's holder and the start times it checked them against. */
const sweep = (mine) => {
  const queue = readQueue();
  const slots = readSlots();
  const holder = readHolder();
  const starts = startTimes([...queue, ...slots].map((t) => t.rec?.pid ?? t.pid).concat(holder ? [holder.pid] : []));
  const keep = (list) =>
    list.filter((t) => {
      // only that pid writes this name, so a stale one can't have been replaced by someone else's
      if (t.file === mine || !isStale(t.file, t.rec, starts)) return true;
      try { unlinkSync(t.file); } catch {}
      return false;
    });
  return { live: keep(queue), slots: keep(slots).filter((s) => s.rec), holder, starts };
};

/** Everyone holding the Mac: the slots, and a lock file holder that isn't one of them (a copy from before the slots, or
 *  a run just creating it), which runs alone. */
const holdersOf = (slots, holder, starts) => {
  const out = slots.map((s) => ({ ...s.rec, sinceMs: Date.parse(s.rec.since) || 0 }));
  if (existsSync(LOCK) && !isStale(LOCK, holder, starts) && !slots.some((s) => s.pid === holder?.pid)) {
    let sinceMs = Date.now(); // its file's mtime: old copies stamp `since` before waiting
    try { sinceMs = statSync(LOCK).mtimeMs; } catch {}
    out.push({ ...(holder ?? { what: "a run just starting" }), kind: "exclusive", legacy: true, sinceMs });
  }
  return out;
};

const describe = (r) =>
  r?.pid ? `${r.what ?? "?"}${r.legacy ? " [lock file only, alone]" : r.kind && r.kind !== "browser" ? ` [${r.kind}]` : ""} (pid ${r.pid}, ${r.cwd}, since ${r.since})` : "a run just starting";
const fmt = (n) => (Math.round(n * 10) / 10).toString();
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const readHistory = () => readJson(HISTORY) ?? {};
/** A script's expected CPU in cores: the median of its last runs, or the kind's default before it has any. */
export const expectedCost = (history, key, kind) => {
  const runs = (history?.[key] ?? []).slice(-HISTORY_RUNS).map((r) => r?.cores).filter(Number.isFinite);
  return runs.length ? median(runs) : DEFAULT_COST[kind];
};
const recordRun = async (key, cores, sec) => {
  const run = { cores: Math.round(cores * 100) / 100, sec: Math.round(sec), at: new Date().toISOString() };
  // two watchdogs finishing at once would each write the file over the other's: look again, and add it again if lost
  for (let i = 0; i < 5; i++) {
    const history = readHistory();
    history[key] = [...(history[key] ?? []), run].slice(-HISTORY_RUNS);
    writeAtomic(HISTORY, JSON.stringify(history, null, 1));
    await sleep(100 + Math.random() * 400);
    if (readHistory()[key]?.some((r) => r.at === run.at && r.cores === run.cores)) return;
  }
};

// headroom: the CPU idle over the last CPU_WINDOW_MS from os.cpus() (sampled on every poll), and the rest from macOS
const cpuRing = [];
const cpuTotals = () => {
  let idle = 0;
  let total = 0;
  for (const { times: t } of cpus()) {
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { t: Date.now(), idle, total };
};
const sampleCpu = () => {
  const s = cpuTotals();
  cpuRing.push(s);
  while (cpuRing.length > 2 && s.t - cpuRing[1].t >= CPU_WINDOW_MS) cpuRing.shift();
};
const freeCores = (a, b) => (b.total > a.total ? ((b.idle - a.idle) / (b.total - a.total)) * cpus().length : null);
const cmd = (file, args) => {
  try {
    return execFileSync(file, args, { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};
/** The warnings in `pmset -g therm`'s output ("" when there's none), or null without one. */
export const thermalWarnings = (text) =>
  text
    ?.split("\n")
    .map((l) => l.trim())
    .filter((l) => {
      if (!l || /^Note: No .* has been recorded$/.test(l)) return false;
      const limit = l.match(/_Limit\s*=\s*(\d+)/);
      if (limit) return Number(limit[1]) < 100;
      const level = l.match(/warning level\D*(\d+)/i); // a level once recorded stays listed, 0 once it's back to normal
      return level ? Number(level[1]) > 0 : /warning|limit/i.test(l);
    })
    .join("; ") ?? null;
/** GPU, memory, power and thermal readings; null for one that couldn't be read (another OS, a missing command). */
const readSystem = () => {
  const io = cmd("ioreg", ["-r", "-d", "1", "-c", "IOAccelerator"]);
  const gpus = io ? [...io.matchAll(/"Device Utilization %"=(\d+)/g)].map((m) => Number(m[1])) : [];
  const pressure = cmd("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]);
  const batt = cmd("pmset", ["-g", "batt"]);
  const warnings = thermalWarnings(cmd("pmset", ["-g", "therm"]));
  return {
    gpu: gpus.length ? Math.max(...gpus) : null,
    pressure: pressure === null ? null : Number(pressure.trim()),
    discharging: batt === null ? null : /\bdischarging\b/.test(batt), // on a too-small charger as on battery
    thermal: warnings,
  };
};
let systemCache = null;
const headroom = () => {
  if (process.env.HEAVY_TEST_HEADROOM) return readJson(process.env.HEAVY_TEST_HEADROOM) ?? {};
  if (!systemCache || Date.now() - systemCache.t > 5000) systemCache = { t: Date.now(), ...readSystem() };
  const [a, b] = [cpuRing[0], cpuRing.at(-1)];
  return { ...systemCache, freeCores: a && b.t - a.t >= CPU_WINDOW_MS ? freeCores(a, b) : null };
};

/** Whether the first in line (`me`: what, kind, key) takes a slot beside `holders`, and if not, why. `headroom()` is
 *  read only once the cheaper rules pass; `lastAdmit` is when the last slot was taken (ms). */
export function decide({ me, holders, cost, headroom: getHeadroom, lastAdmit = 0, now = Date.now(), env = process.env }) {
  if (!holders.length) return { ok: true };
  const s = settings(env);
  const no = (why) => ({ ok: false, why });
  if (holders.length >= s.slotsMax) return no(`HEAVY_SLOTS_MAX is ${s.slotsMax}`);
  const alone = holders.find((h) => h.kind === "exclusive");
  if (alone) return no(`${alone.what ?? "a run just starting"} runs alone`);
  if (me.kind === "exclusive") return no(`${me.what} runs alone, once they're done`);
  if (me.kind === "unity" && holders.filter((h) => h.kind === "unity").length >= s.unityMax)
    return no(`${s.unityMax} Unity at a time (HEAVY_UNITY_MAX)`);
  const newest = Math.max(...holders.map((h) => h.sinceMs ?? (Date.parse(h.since) || 0)));
  if (now - newest < s.minHoldMs) return no(`the newest started ${Math.round((now - newest) / 1000)} s ago (waits ${s.minHoldMs / 1000} s)`);
  if (now - lastAdmit < s.admitGapMs) return no(`the last start was ${Math.round((now - lastAdmit) / 1000)} s ago (waits ${s.admitGapMs / 1000} s)`);
  const h = getHeadroom();
  if (!Number.isFinite(h.gpu)) return no("can't read the GPU");
  if (h.gpu > GPU_MAX) return no(`the GPU is ${h.gpu}% busy`);
  if (h.pressure !== 1) return no(h.pressure == null ? "can't read memory pressure" : `memory pressure is ${h.pressure}`);
  if (h.discharging !== false) return no(h.discharging == null ? "can't read the battery" : "the battery is discharging");
  if (h.thermal !== "") return no(h.thermal == null ? "can't read the thermal state" : `thermal: ${h.thermal}`);
  if (!Number.isFinite(h.freeCores)) return no("measuring the free CPU");
  const spare = h.freeCores - s.reserve;
  if (cost > spare) return no(`${me.key} needs ~${fmt(cost)} cores, ${fmt(Math.max(0, spare))} free beyond the reserve`);
  return { ok: true, why: `${me.key} needs ~${fmt(cost)} cores, ${fmt(spare)} free beyond the reserve` };
}

/** Leaving (this process at exit, or the watchdog after a SIGKILL): drops `pid`'s slot, and hands the lock file to a
 *  holder still there, or removes it when there's none. */
const leave = (pid) => {
  if (readJson(slotFile(pid))?.pid === pid) try { unlinkSync(slotFile(pid)); } catch {}
  if (readHolder()?.pid !== pid) return;
  const others = readSlots().filter((s) => s.rec && s.pid !== pid);
  const starts = startTimes(others.map((s) => s.pid));
  const next = others.find((s) => !isStale(s.file, s.rec, starts));
  if (readHolder()?.pid !== pid) return; // (again: a copy from before the slots may have taken it over meanwhile)
  if (next) try { writeAtomic(LOCK, JSON.stringify(next.rec)); } catch {}
  else try { unlinkSync(LOCK); } catch {}
};

let leaving = false;
const takeSlot = (rec) => {
  writeFileSync(slotFile(process.pid), JSON.stringify(rec));
  if (!leaving) process.on("exit", () => leave(process.pid));
  leaving = true;
};

/** Creates the lock file holding `rec` unless it exists; true when it did. */
const createLock = (rec) => {
  try {
    const fd = openSync(LOCK, "wx");
    writeSync(fd, JSON.stringify(rec));
    closeSync(fd);
    return true;
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    return false;
  }
};

/** Tries once to create the lock file; true when this process holds it. */
const tryLock = async (rec) => {
  if (!createLock(rec)) return false;
  // a waiter that read the last holder's lock as stale just before this could still delete this one: look again
  // once that moment has passed, and wait on whoever holds it if it isn't still ours
  await sleep(300);
  return readHolder()?.pid === process.pid;
};

/** Takes a slot beside the holders. The lock file must stay up while any slot is held: if its holder left meanwhile
 *  (and, seeing nobody else, removed it), it's taken again; if a copy from before the slots got it first, this backs off
 *  and waits on it. */
const joinSlots = async (rec) => {
  takeSlot(rec);
  await sleep(300);
  for (let i = 0; i < 5; i++) {
    const holder = readHolder();
    const slots = readSlots();
    const starts = startTimes([...slots.map((s) => s.pid), ...(holder ? [holder.pid] : [])]);
    if (holder && slots.some((s) => s.pid === holder.pid && s.rec && !isStale(s.file, s.rec, starts))) return true;
    if (existsSync(LOCK) && !isStale(LOCK, holder, starts)) {
      if (holder) break; // a copy from before the slots
    } else {
      if (holder && readHolder()?.pid === holder.pid) try { unlinkSync(LOCK); } catch {}
      if (await tryLock(rec)) return true;
    }
    await sleep(300);
  }
  try { unlinkSync(slotFile(process.pid)); } catch {}
  return false;
};

const startWatchdog = (key) => {
  spawn(process.execPath, [fileURLToPath(import.meta.url), "--watchdog", String(process.pid), key], { detached: true, stdio: "ignore" }).unref();
};

/** pid → { ppid, cpu (s) } for every process, or null when ps failed. */
const processes = () => {
  const text = cmd("ps", ["-A", "-o", "pid=,ppid=,time="]);
  if (text === null) return null;
  const out = new Map();
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(?:(\d+)-)?([\d:.]+)$/);
    if (!m) continue;
    const secs = m[4].split(":").reduce((acc, part) => acc * 60 + Number(part), 0) + Number(m[3] ?? 0) * 86400;
    out.set(Number(m[1]), { ppid: Number(m[2]), cpu: secs });
  }
  return out;
};

/** The detached watchdog of the run `pid`: notes its children and the CPU of everything under it while it holds a slot,
 *  keeps the lock file up meanwhile, and when the run is gone kills its children, leaves its slot and records its CPU. */
async function watchdog(pid, key) {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e.code === "EPERM";
    }
  };
  const children = () => {
    try {
      return execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).split(/\s+/).filter(Boolean).map(Number);
    } catch (e) {
      return e.status === 1 ? [] : null; // 1: none
    }
  };
  let kids = [];
  let heldFrom = null;
  let heldTo = null;
  const base = new Map(); // pid → its CPU when first seen while holding
  const last = new Map();
  while (alive()) {
    const slot = readJson(slotFile(pid));
    const holding = slot?.pid === pid;
    // while it waits, only its children (as cheap as the shell loop this was); while it holds, every process under it
    const procs = holding ? processes() : null;
    if (procs) {
      kids = [...procs].filter(([k, p]) => p.ppid === pid && k !== process.pid).map(([k]) => k);
      const first = heldFrom === null;
      heldFrom ??= Date.now();
      heldTo = Date.now();
      const tree = [pid];
      for (let i = 0; i < tree.length; i++) for (const [k, p] of procs) if (p.ppid === tree[i] && k !== process.pid) tree.push(k);
      for (const k of tree) {
        const { cpu } = procs.get(k);
        if (!base.has(k)) base.set(k, first ? cpu : 0); // what came before the slot isn't counted
        last.set(k, cpu);
      }
    } else if (!holding) {
      kids = (children() ?? kids).filter((k) => k !== process.pid);
    }
    if (holding) {
      // the lock file is up while any slot is held: two holders leaving at once can leave it naming a gone one
      const holder = readHolder();
      const gone = (p) => {
        try {
          process.kill(p, 0);
          return false;
        } catch (e) {
          return e.code === "ESRCH";
        }
      };
      if (!existsSync(LOCK)) {
        try { createLock(slot); } catch {}
      } else if (holder && holder.pid !== pid && gone(holder.pid) && readHolder()?.pid === holder.pid) {
        try { writeAtomic(LOCK, JSON.stringify(slot)); } catch {}
      }
    }
    await sleep(2000);
  }
  if (kids.length) try { execFileSync("kill", kids.map(String), { stdio: "ignore" }); } catch {}
  leave(pid);
  const sec = heldFrom === null ? 0 : (heldTo - heldFrom) / 1000;
  if (sec > 0 && sec >= settings(process.env).minRecordedSec) {
    let cpu = 0;
    for (const [k, c] of last) cpu += c - base.get(k);
    await recordRun(key, cpu / sec, sec);
  }
}

/** Waits (up to HEAVY_LOCK_WAIT_MIN minutes, default 30) until this process holds a slot. `what` names the run (its
 *  first word keys the CPU history); `kind` is "browser" (default), "unity" or "exclusive". */
export async function holdHeavyLock(what, { kind } = {}) {
  if (held || process.env.CI) return;
  kind = kindOf(what, kind);
  held = true;
  const key = keyOf(what);
  startWatchdog(key);
  if (process.env.HEAVY_LOCK === "0") return;
  mkdirSync(QUEUE, { recursive: true });
  mkdirSync(SLOTS, { recursive: true });
  // without its start time every other waiter would take this run for gone
  let started = null;
  for (let i = 0; i < 10 && !(started = startTimes([process.pid])?.get(process.pid)); i++) await sleep(200);
  if (!started) throw new Error("heavy_lock: ps didn't give this process's start time");
  const me = { pid: process.pid, started, what, cwd: process.cwd(), since: new Date().toISOString(), kind };
  const waitMs = Number(process.env.HEAVY_LOCK_WAIT_MIN ?? 30) * 60000;
  const t0 = Date.now();

  const ticket = join(QUEUE, ticketName(Math.max(0, ...readQueue().map((t) => t.n)) + 1));
  const fd = openSync(ticket, "w");
  writeSync(fd, JSON.stringify(me));
  closeSync(fd);
  const dropTicket = () => { try { unlinkSync(ticket); } catch {} };
  process.on("exit", dropTicket);

  const shape = (s) => s.replace(/\d+(\.\d+)?/g, "#");
  let said = "";
  let saidAt = 0;
  const warnedFor = new Set();
  for (;;) {
    const { live, slots, holder, starts } = sweep(ticket);
    if (holder?.pid === process.pid) {
      // the lock file in this waiter's name: its watchdog kept it up for a slot this backed off from (joinSlots), in
      // the moment between the two. Never wait on oneself
      leave(process.pid);
      await sleep(200);
      continue;
    }
    const mine = live.findIndex((t) => t.file === ticket);
    const ahead = mine < 0 ? live : live.slice(0, mine);
    const holders = holdersOf(slots, holder, starts);
    let why = null;
    if (!ahead.length) {
      sampleCpu();
      const rec = { ...me, since: new Date().toISOString() };
      if (!holders.length) {
        // only the first in line takes over a gone holder's lock (read again after the check, which takes a ps: someone
        // may have taken it over meanwhile)
        if (isStale(LOCK, holder, starts) && readHolder()?.pid === holder?.pid) try { unlinkSync(LOCK); } catch {}
        if (await tryLock(rec)) {
          takeSlot(rec);
          writeFileSync(ADMITTED, "");
          dropTicket();
          return;
        }
      } else {
        const cost = expectedCost(readHistory(), key, kind);
        let lastAdmit = 0;
        try { lastAdmit = statSync(ADMITTED).mtimeMs; } catch {}
        const d = decide({ me: { what, kind, key }, holders, cost, headroom, lastAdmit });
        if (d.ok && (await joinSlots(rec))) {
          writeFileSync(ADMITTED, "");
          console.warn(`${what}: started beside ${holders.map((h) => h.what).join(", ")} (${d.why})`);
          dropTicket();
          return;
        }
        why = d.why;
      }
    }
    // said again when who's ahead or running or the reason change (the reason's numbers only every 5 min), and not in
    // the moment between two holders
    const now = holders.length
      ? `${ahead.length ? `#${ahead.length + 1} in line for the heavy lock, behind ${ahead.map((t) => describe(t.rec)).join("; ")}` : "first in line for the heavy lock"}; ${holders.length} running: ${holders.map(describe).join("; ")}${why ? `; ${why}` : ""}`
      : "";
    const saying = [ahead.map((t) => t.pid), holders.map((h) => h.pid), shape(why ?? "")].join("|");
    if (now && (saying !== said || Date.now() - saidAt > 300000)) {
      console.warn(`${now}. HEAVY_LOCK=0 skips the wait`);
      said = saying;
      saidAt = Date.now();
    }
    for (const h of ahead.length ? [] : holders) {
      if (Date.now() - h.sinceMs > LONG_HOLD_MIN * 60000 && !warnedFor.has(h.pid)) {
        console.warn(`${describe(h)} has held it for ${Math.round((Date.now() - h.sinceMs) / 60000)} min`);
        warnedFor.add(h.pid);
      }
    }
    if (Date.now() - t0 > waitMs) {
      dropTicket();
      throw new Error(`gave up waiting ${waitMs / 60000} min for the heavy lock (${holders.map((h) => `${h.what}, pid ${h.pid}`).join("; ") || "?"})`);
    }
    // the first in line looks often, to beat copies from before the queue (they look every 5 s)
    await sleep(ahead.length ? 1000 : holders.length ? 500 : 200);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--watchdog") {
    await watchdog(Number(process.argv[3]), process.argv[4]);
  } else {
    const { live, slots, holder, starts } = sweep(null);
    const holders = holdersOf(slots, holder, starts);
    const history = readHistory();
    if (!holders.length) console.log("free");
    for (const h of holders) console.log(`running: ${describe(h)}, ${Math.round((Date.now() - h.sinceMs) / 60000)} min`);
    live.forEach((t, i) => {
      const what = t.rec?.what;
      const kind = t.rec?.kind ?? kindOf(what);
      console.log(`${i + 1}. ${describe(t.rec)}${kind === "exclusive" ? "" : `, ~${fmt(expectedCost(history, keyOf(what), kind))} cores`}`);
    });
    const a = cpuTotals();
    await sleep(2000);
    const sys = readSystem();
    const free = freeCores(a, cpuTotals());
    console.log(
      `headroom: ${free === null ? "?" : fmt(free)} of ${cpus().length} cores idle over 2 s (reserve ${settings(process.env).reserve}), ` +
        `GPU ${sys.gpu ?? "?"}%, memory pressure ${sys.pressure ?? "?"}, ` +
        `battery ${sys.discharging === null ? "?" : sys.discharging ? "discharging" : "not discharging"}, thermal ${sys.thermal === null ? "?" : sys.thermal || "no warning"}`,
    );
  }
}

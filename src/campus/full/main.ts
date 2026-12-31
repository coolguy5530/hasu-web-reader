/**
 * The campus walk's Unity version (docs/campus.md, "The Unity version"; coolguy5530/hasu-campus), built for WebGL and
 * uploaded to the bucket's `campus-web/` (docs/asset-server.md, "The campus walk's web build"), played from the CDN.
 * The beta's campus on computers from 2026-12-27 to 2026-12-31, when the three.js walk (campus.html) took over; kept
 * for a while, linked from the walk on computers, so testers can compare. Phones and touch screens go to the walk.
 *
 * Every file is a direct CDN request on the signer's prefix signature for `campus-web/`: the loader, data, framework and
 * wasm URLs carry it here, and the player appends `window.hasuAssetQuery` to each StreamingAssets URL it fetches
 * (hasu-campus's HasuPaths.Url), so it's set to the same query. With prefix signing off (the signer's rollback) the
 * files go through the signer instead, a round trip each.
 *
 * Each build sits in its own folder under `campus-web/` (hasu-campus's per-build folders, #151), never written again once
 * it's up, so the build's id versions every file in it. The page reads which one to play from the pointer,
 * `campus-web/current.json`, which hasu-campus's web_sync.mjs rewrites after a new folder passes its check (and `--point`
 * rolls back): a campus release needs nothing from here. The pointer comes through the signer, unversioned, so from the
 * bucket itself, where its `no-store` holds (the CDN would keep it a week). web_sync.mjs takes the POINTER declaration on
 * the `beta` branch as the sign that the page follows the pointer, so it stays one declaration as it is.
 *
 * The concerts' recordings, audio and screen videos are the live viewer's `live/` files: the player asks for each through
 * `window.hasuAssetUrl(path)` (hasu-campus #142), a direct CDN link on the `live/` prefix signature. Even a concert's
 * `index.json` goes direct, not through the signer like the site's assetUrl, where it would count as a live-viewer open
 * (docs/monitoring.md, "Lives opened"): each visit lists all twenty concerts.
 *
 * On cellular data or a slow connection (the Network Information API, Chrome's) it asks before downloading anything.
 */
import "../../index.css";
import { betaEarly } from "../../beta/early";
import { versioned } from "../../assetPaths";
import { encodeAssetPath, parseSignatures, usable, type Signatures } from "../../assetSigningCore";
import { runsUnityCampus } from "../device";

if (__BETA__) {
  betaEarly();
  void import("../../beta").then((m) => m.installBeta());
}

declare global {
  interface Window {
    /** read by the player for its StreamingAssets URLs (hasu-campus's Plugins/WebGL/HasuWeb.jslib) */
    hasuAssetQuery?: string;
    /** read by the player for the concerts' `live/` files (hasu-campus's HasuPaths.AssetUrl): a URL to GET, or "" */
    hasuAssetUrl?: (path: string) => string;
    createUnityInstance?: (canvas: HTMLCanvasElement, config: Record<string, unknown>, onProgress: (p: number) => void) => Promise<unknown>;
  }
}

const SIGNER = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
const POINTER = "campus-web/current.json";
/** the folder the signer signs: one signature for every build's folder in it */
const SIGNED = "campus-web/";

const $ = (id: string) => document.getElementById(id)!;
const say = (text: string) => ($("status").textContent = text);

/** The signer's prefix signatures, if it answers with usable ones. */
async function signatures(): Promise<Signatures | null> {
  try {
    const res = await fetch(`${SIGNER}/sign-prefixes`, { credentials: "omit", signal: AbortSignal.timeout(20_000) });
    const sigs = res.ok ? parseSignatures(await res.json()) : null;
    return usable(sigs, Date.now()) ? sigs : null;
  } catch {
    // the signer unreachable: the per-file links fail the same way, and say so
    return null;
  }
}

/** The build the pointer names: its folder (`campus-web/2516986dd42f/`) and id, or null if it can't be read. */
async function currentBuild(): Promise<{ folder: string; build: string } | null> {
  try {
    const res = await fetch(`${SIGNER}/${POINTER}`, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`${POINTER}: HTTP ${res.status}`);
    const { folder, build } = await res.json();
    if (typeof build === "string" && /^[0-9a-f]{12}$/.test(build) && folder === `campus-web/${build}/`) return { folder, build };
    throw new Error(`${POINTER}: no build in ${JSON.stringify({ folder, build })}`);
  } catch (e) {
    console.warn("[campus-full]", e);
    return null;
  }
}

/** Where the build's files are, and the query each of their URLs carries: the build's id is their version. */
function source(sigs: Signatures | null, { folder, build }: { folder: string; build: string }): { base: string; query: string } {
  const v = `v=${build}`;
  // straight to the CDN, which keeps path + v for 7 days (the version first: the CDN wants the four signed parameters last)
  if (sigs?.prefixes[SIGNED]) return { base: `${sigs.base}/${folder}`, query: `${v}&${sigs.prefixes[SIGNED]}` };
  return { base: `${SIGNER}/${folder}`, query: v };
}

/**
 * The player's link to a concert's file (`live/fes-20251228/audio.m4a`): direct on the `live/` signature when the file's
 * directory has a version, else the signer's; "" for anything outside `live/`. The player asks for `live/` itself to learn
 * whether the page signs at all (hasu-campus's WebLive.Available), so that gets a (signer's) link too.
 */
function liveFileUrl(sigs: Signatures | null, path: string): string {
  if (typeof path !== "string" || !/^live\/[^?#]*$/.test(path)) return "";
  const rest = encodeAssetPath(versioned(path));
  // (after encoding, which decodes each segment first: a `%2e%2e` is a `..` by then)
  if (rest.split("?")[0].split("/").some((seg) => seg === ".." || seg === ".")) return "";
  const signature = sigs?.prefixes["live/"];
  return signature && rest.includes("?v=") ? `${sigs!.base}/${rest}&${signature}` : `${SIGNER}/${rest}`;
}

/** the player's progress through its start-up files (hasu-campus logs it every 5%): "[campus] loading 53% of 209 MB" */
const LOADING_LINE = /\[campus\] loading (\d+(?:\.\d+)?)% of (\d+(?:\.\d+)?) MB/;
/** then through the walk's start, 0–99, only up (players from hasu-campus #145): "[campus] starting 34% · Loading Kaho" */
const STARTING_LINE = /\[campus\] starting (\d+(?:\.\d+)?)%\s*[·:-]\s*(.+?)\s*…?$/;

interface Progress {
  ready(): void;
  /** the start-up files */
  loading(percent: number, mb: number): void;
  /** the walk's start */
  starting(percent: number, step: string): void;
  crash(): void;
}

/**
 * The walk is up when the player says so on the console ("[campus] ready, walking as …"), its progress shows there, and a
 * crash too (the player's other "[campus]" errors aren't fatal). -> a function that puts the console back.
 */
function watchConsole(on: Progress): () => void {
  const kept = (["log", "warn", "error"] as const).map((k) => [k, console[k]] as const);
  for (const [k, was] of kept) {
    console[k] = (...args: unknown[]) => {
      try {
        // (a line's first line: Unity ends them with a newline, and a stack trace may follow)
        const line = args.filter((a) => typeof a === "string").join(" ").split("\n")[0];
        const loading = line.includes("[campus] ") ? LOADING_LINE.exec(line) : null;
        const starting = line.includes("[campus] ") && !loading ? STARTING_LINE.exec(line) : null;
        if (line.includes("[campus] ready")) on.ready();
        else if (loading) on.loading(Number(loading[1]), Number(loading[2]));
        else if (starting) on.starting(Number(starting[1]), starting[2]);
        // (the player's own failure: its start-up files didn't all come, and it stops there; WebBoot.cs)
        else if (/out of memory|RuntimeError|Aborted\(|\[campus\] web files: \d+ failed/.test(line)) on.crash();
      } catch {
        // never in the way of the line itself
      }
      was.apply(console, args);
    };
  }
  return () => {
    for (const [k, was] of kept) console[k] = was;
  };
}

/** what the page reads of `navigator.connection` (Chrome; Safari and Firefox have none) */
interface Connection extends EventTarget {
  type?: string;
  effectiveType?: string;
  saveData?: boolean;
}

/** Cellular data, a 3G-or-slower connection, or Data Saver: a 300 MB download is worth asking about. */
const costlyConnection = (c: Connection) =>
  c.type === "cellular" || ["slow-2g", "2g", "3g"].includes(c.effectiveType ?? "") || c.saveData === true;

/**
 * Resolves when the page may download the build: at once, unless the connection looks costly, and then when "Load anyway"
 * is pressed or the connection stops looking costly (moved onto Wi-Fi). Without the API (Safari, Firefox) at once: the
 * page's note already gives the size.
 */
function mayDownload(): Promise<void> {
  const conn = (navigator as Navigator & { connection?: Connection }).connection;
  if (!conn || !costlyConnection(conn)) return Promise.resolve();
  const shown = ["note", "bar", "status"].map((id) => $(id));
  for (const el of shown) el.hidden = true;
  $("warn").hidden = false;
  return new Promise((resolve) => {
    const go = () => {
      conn.removeEventListener("change", onChange);
      $("load-anyway").removeEventListener("click", go);
      $("warn").hidden = true;
      for (const el of shown) el.hidden = false;
      resolve();
    };
    const onChange = () => {
      if (!costlyConnection(conn)) go();
    };
    conn.addEventListener("change", onChange);
    $("load-anyway").addEventListener("click", go);
  });
}

/** The bar's three stages, sized roughly by how long each takes: the player's 14 MB, its start-up files, the walk's start. */
const STAGES = { player: [0, 0.1], files: [0.1, 0.4], starting: [0.4, 1] } as const;
/** a line overdue by this long shows the page is still working (the seconds since the last one, the bar pulsing) */
const QUIET_MS = 10_000;
/** and by this long, that something may be wrong */
const STUCK_MS = 180_000;
/** without the walk's start lines (a player from before them), how fast the bar creeps across that stage: two thirds in this */
const CREEP_MS = 45_000;
/** how long after the start-up files a player's first start line may take (it loads the campus's scene first) */
const START_GRACE_MS = 15_000;

/**
 * The loading bar and its label (docs/campus.md, "The Unity version"). It only moves forward, no stage fills while work
 * remains in it, and with no news for a while it says how long it's been, so it never looks frozen.
 */
function loadingBar() {
  const fillEl = $("bar-fill") as HTMLElement;
  const quiet = $("quiet");
  let share = 0;
  let last = Date.now();
  let linesSeen = false; // any of the player's progress lines
  let filesDone = 0; // when the start-up files finished
  let creepFrom = 0; // when the bar began creeping, for a player without the start's lines
  let startFrom = -1; // where the bar was at the first start line: the start fills from there (it may have crept)
  let ended = false;
  const show = (to: number, label: string) => {
    if (ended) return;
    share = Math.max(share, Math.min(to, 0.995));
    fillEl.style.width = `${(share * 100).toFixed(1)}%`;
    say(label);
    last = Date.now();
    quiet.hidden = true;
    fillEl.classList.remove("animate-pulse");
  };
  const at = (stage: keyof typeof STAGES, fraction: number) => STAGES[stage][0] + (STAGES[stage][1] - STAGES[stage][0]) * Math.min(Math.max(fraction, 0), 1);
  const timer = setInterval(() => {
    if (ended) return;
    const now = Date.now();
    if (filesDone && startFrom < 0 && !creepFrom && now - filesDone > START_GRACE_MS) {
      // no start lines: a player from before them
      creepFrom = now;
      say("Starting the walk (up to a minute)…");
    }
    if (creepFrom && startFrom < 0) {
      // the start's own lines missing: creep through its stage, slower and slower, never to its end
      share = Math.max(share, at("starting", 0.95 * (1 - Math.exp(-(now - creepFrom) / CREEP_MS))));
      fillEl.style.width = `${(share * 100).toFixed(1)}%`;
    }
    const idle = now - last;
    if (idle < QUIET_MS) return;
    quiet.hidden = false;
    fillEl.classList.add("animate-pulse");
    quiet.textContent =
      idle >= STUCK_MS ? "This is taking longer than usual. If nothing changes, reload to try again." : `Still working… ${Math.round(idle / 1000)} s`;
  }, 1000);
  const stop = () => {
    ended = true;
    clearInterval(timer);
  };
  return {
    player: (p: number) => {
      if (!linesSeen) show(at("player", p), `Loading the player… ${Math.round(p * 100)}%`);
    },
    /** the player is up; a player without any progress lines says no more than this until it's ready */
    playerUp: () => {
      if (!linesSeen) show(STAGES.player[1], "Loading the campus…");
    },
    files: (percent: number, mb: number) => {
      linesSeen = true;
      if (percent < 100) return show(at("files", percent / 100), `Downloading the start-up files… ${Math.round(percent)}% of ${Math.round(mb)} MB`);
      // the files are in: the walk's start comes next, said by its own lines (or crept through without them, the timer)
      show(STAGES.files[1], "Opening the campus…");
      filesDone = Date.now();
    },
    /** the label's percent is the whole bar's, so a step's never seems to restart */
    starting: (percent: number, step: string) => {
      linesSeen = true;
      if (startFrom < 0) startFrom = Math.max(share, STAGES.starting[0]);
      const to = startFrom + (1 - startFrom) * Math.min(Math.max(percent, 0), 100) / 100;
      show(to, `${step}… ${Math.round(Math.max(share, to) * 100)}%`);
    },
    fail: (label: string) => {
      show(share, label);
      stop();
    },
    stop,
  };
}

async function start() {
  // a phone or a touch screen: the three.js walk instead
  if (!runsUnityCampus()) {
    location.replace(`${import.meta.env.BASE_URL}campus.html`);
    return;
  }
  if (!SIGNER) {
    say("No asset server in this build (VITE_ASSET_BASE_URL).");
    return;
  }
  await mayDownload();
  const [sigs, build] = await Promise.all([signatures(), currentBuild()]);
  if (!build) {
    say("Couldn't load the campus. Reload the page to try again.");
    return;
  }
  const { base, query } = source(sigs, build);
  window.hasuAssetQuery = query;
  window.hasuAssetUrl = (path) => liveFileUrl(sigs, path);
  const url = (path: string) => `${base}${path}?${query}`;
  const bar = loadingBar();
  const unwatch = watchConsole({
    ready() {
      bar.stop();
      unwatch();
      document.getElementById("overlay")?.remove();
      $("unity-canvas").focus();
    },
    loading: bar.files,
    starting: bar.starting,
    crash: () => bar.fail("Couldn't load the campus. Reload the page to try again."),
  });
  const script = document.createElement("script");
  script.src = url("Build/CampusWeb.loader.js");
  script.onerror = () => bar.fail("Couldn't load the campus.");
  script.onload = () => {
    window.createUnityInstance!(
      $("unity-canvas") as HTMLCanvasElement,
      {
        dataUrl: url("Build/CampusWeb.data.unityweb"),
        frameworkUrl: url("Build/CampusWeb.framework.js.unityweb"),
        codeUrl: url("Build/CampusWeb.wasm.unityweb"),
        streamingAssetsUrl: `${base}StreamingAssets`,
        companyName: "DefaultCompany",
        productName: "Hasunosora Campus Walk",
        productVersion: "1.0",
      },
      bar.player
    ).then(bar.playerUp, (e) => {
      console.warn("[campus-full]", e);
      bar.fail("Couldn't load the campus.");
    });
  };
  document.body.appendChild(script);
}

void start();

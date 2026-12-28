/**
 * The full campus (docs/campus.md, "The full campus"): the campus walk's Unity version (coolguy5530/hasu-campus), built
 * for WebGL and uploaded to the bucket's `campus-web/` (docs/asset-server.md, "The campus walk's web build"), played from
 * the CDN. The beta's only, for computers.
 *
 * Every file is a direct CDN request on the signer's prefix signature for `campus-web/`: the loader, data, framework and
 * wasm URLs carry it here, and the player appends `window.hasuAssetQuery` to each StreamingAssets URL it fetches
 * (hasu-campus's HasuPaths.Url), so it's set to the same query. With prefix signing off (the signer's rollback) the
 * files go through the signer instead, a round trip each.
 */
import "../../index.css";
import { betaEarly } from "../../beta/early";
import { parseSignatures, usable } from "../../assetSigningCore";
import { BETA_ASSET_VERSIONS } from "../../assetVersionsBeta";
import { isTouch } from "../../live/touch";

if (__BETA__) {
  betaEarly();
  void import("../../beta").then((m) => m.installBeta());
}

declare global {
  interface Window {
    /** read by the player for its StreamingAssets URLs (hasu-campus's Plugins/WebGL/HasuWeb.jslib) */
    hasuAssetQuery?: string;
    createUnityInstance?: (canvas: HTMLCanvasElement, config: Record<string, unknown>, onProgress: (p: number) => void) => Promise<unknown>;
  }
}

const SIGNER = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
const FOLDER = "campus-web/";
/** one version for the whole build (scripts/update_asset_versions.py, WHOLE_FOLDERS): the player adds one query to every URL */
const VERSION = BETA_ASSET_VERSIONS["campus-web"];

const $ = (id: string) => document.getElementById(id)!;
const say = (text: string) => ($("status").textContent = text);

/** Where the build's files are, and the query each of their URLs carries. */
async function source(): Promise<{ base: string; query: string }> {
  const v = VERSION ? `v=${VERSION}` : "";
  // only a versioned build goes straight to the CDN, which keeps path + v for 7 days (nothing would replace an
  // unversioned copy); without a version the signer's unversioned links go to the bucket itself
  if (v) {
    try {
      const res = await fetch(`${SIGNER}/sign-prefixes`, { credentials: "omit", signal: AbortSignal.timeout(20_000) });
      const sigs = res.ok ? parseSignatures(await res.json()) : null;
      // (the version first: the CDN wants the four signed parameters last)
      if (usable(sigs, Date.now()) && sigs.prefixes[FOLDER]) return { base: `${sigs.base}/${FOLDER}`, query: `${v}&${sigs.prefixes[FOLDER]}` };
    } catch {
      // the signer unreachable: the per-file links below fail the same way, and say so
    }
  }
  return { base: `${SIGNER}/${FOLDER}`, query: v };
}

/**
 * The walk is up when the player says so on the console ("[campus] ready, walking as …"), and a crash shows there too
 * (the player's other "[campus]" errors aren't fatal). -> a function that puts the console back.
 */
function watchConsole(onReady: () => void, onCrash: () => void): () => void {
  const kept = (["log", "warn", "error"] as const).map((k) => [k, console[k]] as const);
  for (const [k, was] of kept) {
    console[k] = (...args: unknown[]) => {
      try {
        const line = args.filter((a) => typeof a === "string").join(" ");
        if (line.includes("[campus] ready")) onReady();
        else if (/out of memory|RuntimeError|Aborted\(/.test(line)) onCrash();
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

async function start() {
  // (an iPad's Safari says it's a Mac)
  if (isTouch() || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) {
    $("bar").remove();
    say("This needs a computer: it's too big for a phone.");
    return;
  }
  if (!SIGNER) {
    say("No asset server in this build (VITE_ASSET_BASE_URL).");
    return;
  }
  const { base, query } = await source();
  window.hasuAssetQuery = query;
  const url = (path: string) => `${base}${path}${query ? `?${query}` : ""}`;
  let done = false;
  const unwatch = watchConsole(
    () => {
      done = true;
      unwatch();
      document.getElementById("overlay")?.remove();
      $("unity-canvas").focus();
    },
    () => {
      if (!done) say("Couldn't load the campus.");
      done = true;
    }
  );
  const script = document.createElement("script");
  script.src = url("Build/CampusWeb.loader.js");
  script.onerror = () => say("Couldn't load the campus.");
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
      (p) => {
        ($("bar-fill") as HTMLElement).style.width = `${Math.round(p * 100)}%`;
        if (p < 1) say(`Loading the player… ${Math.round(p * 100)}%`);
      }
    ).then(
      () => {
        if (!done) say("Loading the campus…");
      },
      (e) => {
        console.warn("[campus-full]", e);
        done = true;
        say("Couldn't load the campus.");
      }
    );
  };
  document.body.appendChild(script);
}

void start();

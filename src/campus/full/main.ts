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
  try {
    const res = await fetch(`${SIGNER}/sign-prefixes`, { credentials: "omit" });
    const sigs = res.ok ? parseSignatures(await res.json()) : null;
    // (the version first: the CDN wants the four signed parameters last)
    if (usable(sigs, Date.now()) && sigs.prefixes[FOLDER]) return { base: `${sigs.base}/${FOLDER}`, query: [v, sigs.prefixes[FOLDER]].filter(Boolean).join("&") };
  } catch {
    // the signer unreachable: the per-file links below fail the same way, and say so
  }
  return { base: `${SIGNER}/${FOLDER}`, query: v };
}

/** The walk is up when it says so on the console ("[campus] ready, walking as …"); it says "[campus]" errors there too. */
function watchConsole(onReady: () => void, onFailed: () => void) {
  for (const k of ["log", "warn", "error"] as const) {
    const was = console[k].bind(console);
    console[k] = (...args: unknown[]) => {
      const line = args.map(String).join(" ");
      if (line.includes("[campus] ready")) onReady();
      else if ((k === "error" && line.startsWith("[campus]")) || /out of memory|RuntimeError|Aborted\(/.test(line)) onFailed();
      was(...args);
    };
  }
}

async function start() {
  if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) {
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
  watchConsole(
    () => {
      done = true;
      $("overlay").remove();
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

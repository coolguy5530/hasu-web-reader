import { ASSET_VERSIONS, MISSING_ASTC_GLBS } from "./assetVersions";
import { BETA_ASSET_VERSIONS, BETA_MISSING_ASTC_GLBS } from "./assetVersionsBeta";

/** More directories' versions, registered by the pages that use them (the gacha's: src/assetVersionsGacha.ts; the MV player's: src/assetVersionsMv.ts). */
const extraVersions: Record<string, string>[] = [];

/**
 * Register a table of directory versions (a page's own, kept out of every page's shared table), before the page asks
 * for its files: the gacha's pages register src/assetVersionsGacha.ts (src/gacha/versions.ts).
 */
export function addAssetVersions(versions: Record<string, string>): void {
  if (!extraVersions.includes(versions)) extraVersions.push(versions);
}

/**
 * The version of a bucket file's directory (src/assetVersions.ts), from the file's path; undefined for none. The beta
 * lane's folders are in src/assetVersionsBeta.ts, read only by the beta build and dev servers (a beta feature's branch):
 * main's build leaves them out (#310). A page's own table (the gacha's) comes from addAssetVersions.
 */
export function dirVersion(file: string): string | undefined {
  let dir = file.slice(0, file.lastIndexOf("/"));
  try {
    dir = decodeURIComponent(dir);
  } catch {
    // keep it encoded
  }
  const v = ASSET_VERSIONS[dir] ?? (__BETA__ || import.meta.env.DEV ? BETA_ASSET_VERSIONS[dir] : undefined);
  if (v !== undefined) return v;
  for (const t of extraVersions) if (t[dir] !== undefined) return t[dir];
  return undefined;
}

/**
 * Whether the bucket doesn't have `url`'s file, as the version tables know it: one of a costume or story prop's ASTC GLBs
 * (`<id>_astc.glb`, `_astc_lo.glb`, `_astc_lo256.glb`) that its folder lacks (MISSING_ASTC_GLBS: a prop with nothing to
 * split, one kept plain; scripts/update_asset_versions.py, #1026), so a loader goes on to the next GLB without waiting
 * for the 404. `url` in any form (a local `/assets/` path, the signer's, a direct link): the folder is the last three
 * directories (`3d/ppadv/<id>`). False for anything else, and for a folder uploaded since the tables were made.
 */
export function notInBucket(url: string): boolean {
  let path = url.replace(/[?#].*$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep it encoded
  }
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  const dir = parts.slice(-3).join("/"), id = parts[parts.length - 1];
  const missing = MISSING_ASTC_GLBS[dir] ?? (__BETA__ || import.meta.env.DEV ? BETA_MISSING_ASTC_GLBS[dir] : undefined);
  return !!missing?.some((suffix) => name === `${id}${suffix}`);
}

/** A fetch's method, from its init or its Request. */
export function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
}

/** A fetch's URL as given (a string, a URL or a Request). */
export function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** A fetch's abort signal, from its init or its Request. */
export function requestSignal(input: RequestInfo | URL, init?: RequestInit): AbortSignal | undefined {
  return init?.signal ?? (input instanceof Request ? input.signal : undefined);
}

/**
 * Append `v=<version of the file's directory>` (src/assetVersions.ts, scripts/update_asset_versions.py).
 * The signer keys its signed URLs on it, so after a re-export is uploaded and the versions redeployed,
 * the browser asks for URLs it has never cached instead of serving old copies (a versioned signed link
 * stays the same for a 6-day window, and the bucket's objects are cached for 7 days).
 */
export function versioned(path: string): string {
  const q = path.indexOf("?");
  const file = q < 0 ? path : path.slice(0, q);
  // only files (a name with an extension): a directory base (a prop's textureDir, `/assets/live/costume`)
  // gets joined with file names, and those URLs are versioned when they come through here
  const slash = file.lastIndexOf("/");
  if (slash < 0 || !file.slice(slash + 1).includes(".") || /[?&]v=/.test(path)) return path;
  const v = dirVersion(file);
  return v ? `${path}${q < 0 ? "?" : "&"}v=${v}` : path;
}

import { ASSET_VERSIONS } from "./assetVersions";
import { BETA_ASSET_VERSIONS } from "./assetVersionsBeta";

/**
 * The version of a bucket file's directory (src/assetVersions.ts), from the file's path; undefined for none. The beta
 * lane's folders are in src/assetVersionsBeta.ts, read only by the beta build and dev servers (a beta feature's branch):
 * main's build leaves them out (#310).
 */
export function dirVersion(file: string): string | undefined {
  let dir = file.slice(0, file.lastIndexOf("/"));
  try {
    dir = decodeURIComponent(dir);
  } catch {
    // keep it encoded
  }
  return ASSET_VERSIONS[dir] ?? (__BETA__ || import.meta.env.DEV ? BETA_ASSET_VERSIONS[dir] : undefined);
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

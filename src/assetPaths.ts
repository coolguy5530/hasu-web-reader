import { ASSET_VERSIONS } from "./assetVersions";

/** The version of a bucket file's directory (src/assetVersions.ts), from the file's path; undefined for none. */
export function dirVersion(file: string): string | undefined {
  let dir = file.slice(0, file.lastIndexOf("/"));
  try {
    dir = decodeURIComponent(dir);
  } catch {
    // keep it encoded
  }
  return ASSET_VERSIONS[dir];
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

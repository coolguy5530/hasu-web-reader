/** The pure parts of assetSigning.ts (no page state, so node tests can import them: src/assetSigning.test.mjs). */

/** never build a link on signatures with less than this left: a page may load a file from it hours later */
export const MIN_LEFT_MS = 6 * 3600_000;
const SIG_QUERY = /^URLPrefix=([A-Za-z0-9_-]+={0,2})&Expires=(\d+)&KeyName=[A-Za-z0-9_-]{1,63}&Signature=[A-Za-z0-9_-]+={0,2}$/;
/** a viewer load: stays on the signer, whose request log counts them (docs/monitoring.md, "Lives opened") */
const LIVE_OPEN = /^live\/[^/?]+\/index\.json\?/;
/** the four signed parameters, appended last by toDirect */
const SIGNED_TAIL = /&URLPrefix=[^&]*&Expires=\d+&KeyName=[^&]*&Signature=[^&]*$/;

export interface Signatures {
  /** the CDN origin, `https://host` */
  base: string;
  /** unix s: when the signatures stop working */
  expires: number;
  /** "3d/" -> `URLPrefix=…&Expires=…&KeyName=…&Signature=…`, or "" where `base` needs none (R2's public domain, #753) */
  prefixes: Record<string, string>;
}

function decodeBase64Url(s: string): string | null {
  try {
    return atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
}

/**
 * The signer's answer, if it's whole: only signatures for `<base>/<their prefix>` at the answer's expiry are kept, and
 * empty ones (a public origin: the signer's r2 mode, #753).
 */
export function parseSignatures(raw: unknown): Signatures | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<Signatures>;
  if (typeof r.base !== "string" || !/^https:\/\/[^/?#]+$/.test(r.base)) return null;
  if (typeof r.expires !== "number" || !r.prefixes || typeof r.prefixes !== "object") return null;
  const prefixes: Record<string, string> = {};
  for (const [prefix, query] of Object.entries(r.prefixes)) {
    if (!/^[A-Za-z0-9_-]+\/$/.test(prefix) || typeof query !== "string") continue;
    const m = SIG_QUERY.exec(query);
    if (query !== "" && (!m || Number(m[2]) !== r.expires || decodeBase64Url(m[1]) !== `${r.base}/${prefix}`)) continue;
    prefixes[prefix] = query;
  }
  return Object.keys(prefixes).length ? { base: r.base, expires: r.expires, prefixes } : null;
}

/** Whether `s` is a public origin's (the signer's r2 mode): nothing signed, so nothing a refusal could revoke. */
export const isPublic = (s: Signatures): boolean => Object.values(s.prefixes).every((q) => q === "");

/** Whether links may still be built on `s` at `now` (ms). */
export const usable = (s: Signatures | null, now: number): s is Signatures => !!s && s.expires * 1000 - now > MIN_LEFT_MS;

/**
 * A bucket path (with its query) with each path segment percent-encoded the way the signer writes its links
 * (`encodeGcsPath`: RFC 3986, so `@` `(` `!` too), whatever the caller did: the signer's redirect and the page's own
 * direct link to a file are then the same URL, and the browser's HTTP cache holds one copy. Idempotent.
 */
export function encodeAssetPath(pathAndQuery: string): string {
  const q = pathAndQuery.indexOf("?");
  const path = q < 0 ? pathAndQuery : pathAndQuery.slice(0, q);
  const enc = (seg: string) => {
    let raw = seg;
    try {
      raw = decodeURIComponent(seg);
    } catch {
      // a stray % stays as it is, encoded below
    }
    return encodeURIComponent(raw).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  };
  return path.split("/").map(enc).join("/") + (q < 0 ? "" : pathAndQuery.slice(q));
}

/** A versioned signer URL (`<signerBase>/<path>?v=…`) as a direct, prefix-signed CDN link, if `s` has a signature for it. */
export function toDirect(url: string, signerBase: string, s: Signatures | null): string {
  if (!signerBase || !s || !url.startsWith(`${signerBase}/`)) return url;
  const rest = url.slice(signerBase.length + 1);
  if (!/\?(.*&)?v=/.test(rest) || rest.includes("#") || LIVE_OPEN.test(rest)) return url;
  for (const [prefix, query] of Object.entries(s.prefixes)) {
    if (rest.startsWith(prefix)) return `${s.base}/${encodeAssetPath(rest)}${query ? `&${query}` : ""}`;
  }
  return url;
}

/** a live's index.json, versioned or not: it stays on the signer, whose log counts the lives opened */
const LIVE_INDEX = /^live\/[^/?]+\/index\.json(\?|$)/;

/**
 * A signer URL (`<signerBase>/<path>[?v=…]`) as a plain link to the public origin the files are on (`directBase`,
 * VITE_ASSET_DIRECT_URL: R2's domain, #753): every file, versioned or not, from a page's first request, with no
 * `/sign-prefixes` round trip. But a live's index.json (the admin's lives-opened count reads the signer's log of it), and
 * anything that isn't a file path or has a fragment, stay as they are.
 */
export function toPublicDirect(url: string, signerBase: string, directBase: string): string {
  if (!signerBase || !directBase || !url.startsWith(`${signerBase}/`)) return url;
  const rest = url.slice(signerBase.length + 1);
  if (rest.includes("#") || LIVE_INDEX.test(rest) || !/^[^?]*\.[A-Za-z0-9]+(\?|$)/.test(rest)) return url;
  return `${directBase}/${encodeAssetPath(rest)}`;
}

/** A link to the CDN (signed by toDirect or not) as the signer URL it stands for; `cdnOrigins`, the CDN hosts in play. */
export function toCanonical(url: string, signerBase: string, cdnOrigins: (string | null | undefined)[]): string {
  if (!signerBase) return url;
  for (const origin of cdnOrigins) {
    if (origin && url.startsWith(`${origin}/`)) return `${signerBase}/${encodeAssetPath(url.slice(origin.length + 1).replace(SIGNED_TAIL, ""))}`;
  }
  return url;
}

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
  /** unix s: when the signatures stop working, and when to ask for the next window's */
  expires: number;
  renew: number;
  /** "3d/" -> `URLPrefix=…&Expires=…&KeyName=…&Signature=…` */
  prefixes: Record<string, string>;
}

function decodeBase64Url(s: string): string | null {
  try {
    return atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
}

/** The signer's answer, if it's whole: only signatures for `<base>/<their prefix>` at the answer's expiry are kept. */
export function parseSignatures(raw: unknown): Signatures | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<Signatures>;
  if (typeof r.base !== "string" || !/^https:\/\/[^/?#]+$/.test(r.base)) return null;
  if (typeof r.expires !== "number" || typeof r.renew !== "number" || !r.prefixes || typeof r.prefixes !== "object") return null;
  const prefixes: Record<string, string> = {};
  for (const [prefix, query] of Object.entries(r.prefixes)) {
    const m = typeof query === "string" ? SIG_QUERY.exec(query) : null;
    if (!/^[A-Za-z0-9_-]+\/$/.test(prefix) || !m || Number(m[2]) !== r.expires || decodeBase64Url(m[1]) !== `${r.base}/${prefix}`) continue;
    prefixes[prefix] = query as string;
  }
  return Object.keys(prefixes).length ? { base: r.base, expires: r.expires, renew: r.renew, prefixes } : null;
}

/** Whether links may still be built on `s` at `now` (ms). */
export const usable = (s: Signatures | null, now: number): s is Signatures => !!s && s.expires * 1000 - now > MIN_LEFT_MS;

/** A versioned signer URL (`<signerBase>/<path>?v=…`) as a direct, prefix-signed CDN link, if `s` has a signature for it. */
export function toDirect(url: string, signerBase: string, s: Signatures | null, now: number): string {
  if (!signerBase || !usable(s, now) || !url.startsWith(`${signerBase}/`)) return url;
  const rest = url.slice(signerBase.length + 1);
  if (!/\?(.*&)?v=/.test(rest) || rest.includes("#") || LIVE_OPEN.test(rest)) return url;
  for (const [prefix, query] of Object.entries(s.prefixes)) {
    if (rest.startsWith(prefix)) return `${s.base}/${rest}&${query}`;
  }
  return url;
}

/** A link to the CDN (signed by toDirect or not) as the signer URL it stands for. */
export function toCanonical(url: string, signerBase: string, cdnOrigin: string | null): string {
  if (!signerBase || !cdnOrigin || !url.startsWith(`${cdnOrigin}/`)) return url;
  return `${signerBase}/${url.slice(cdnOrigin.length + 1).replace(SIGNED_TAIL, "")}`;
}

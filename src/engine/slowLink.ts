/** Under this (16 Mbps), line 1's ~13 MB of GLBs take longer to come than to parse on a phone (4 s with the CPU 4x slowed) */
export const SLOW_LINK_BYTES_PER_SEC = 2e6;

/**
 * Whether the page's downloads so far came slower than SLOW_LINK_BYTES_PER_SEC: the fastest same-origin file of 64 KB or
 * more (the build's JS, the part's JSON), its bytes over the time from its first byte to its last (Resource Timing, so
 * the wait for the first byte doesn't count; the bucket's files have no sizes there). Not known (all from the HTTP
 * cache: the same part opened again within Pages' 10 minutes, whose BGM and GLBs are in assetCache's copies by then):
 * `unknown` (slow by default, as a phone may be).
 */
export function slowLink(unknown = true): boolean {
  let fastest = 0;
  for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    // (downloads only: a cache hit's transferSize is 0, a 304's its headers alone, under the body's size)
    if (e.transferSize <= e.encodedBodySize || e.encodedBodySize < 64_000 || !e.responseStart) continue;
    fastest = Math.max(fastest, e.encodedBodySize / Math.max((e.responseEnd - e.responseStart) / 1000, 0.001));
  }
  return fastest ? fastest < SLOW_LINK_BYTES_PER_SEC : unknown;
}

/**
 * slowLink measured slow, or the browser saying so where it can (Chrome on Android: data saver on, or a 2g/3g
 * connection; its `downlink` is capped at 10 Mbps, so it can't say a link is fast). Not measured (the page's files all
 * from the HTTP cache, a returning visitor): not slow, so a fast link isn't given the soft costumes for it. Picks the
 * costumes' 256 px first download (deferredMip0.ts).
 */
export function slowConnection(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (c?.saveData || /2g|3g/.test(c?.effectiveType ?? "")) return true;
  return slowLink(false);
}

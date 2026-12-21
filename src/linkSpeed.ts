/**
 * How fast the page's downloads have come so far: the fastest same-origin file of 64 KB or more (the build's JS, a
 * part's JSON), its bytes over the time from its first byte to its last (Resource Timing, so the wait for the first byte
 * doesn't count; the bucket's files have no sizes there), in bytes a second. null when nothing tells: every such file came
 * from the HTTP cache (a cache hit's transferSize is 0, a 304's its headers alone, under the body's size).
 * The story reader's slow-link check (StageCanvas, #213) and the gacha's movie size (gacha/movieVariant.ts) read it.
 */
export function linkBytesPerSec(): number | null {
  let fastest = 0;
  for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    if (e.transferSize <= e.encodedBodySize || e.encodedBodySize < 64_000 || !e.responseStart) continue;
    fastest = Math.max(fastest, e.encodedBodySize / Math.max((e.responseEnd - e.responseStart) / 1000, 0.001));
  }
  return fastest > 0 ? fastest : null;
}

/** Under this (16 Mbps) a link is slow: the story reader's line 1, ~13 MB of GLBs, takes longer to come than to parse on a
 * phone (4 s with the CPU 4x slowed; StageCanvas, #213); the gacha gives such a link its small movies. */
export const SLOW_LINK_BYTES_PER_SEC = 2e6;

/**
 * A file's bytes with the download's progress, for a loading bar (the gacha's pill, the choreo viewer's venue bar).
 *
 * The total is Content-Length (readable cross-origin), or, for a file that holds its own length in a header (`header`: a
 * GLB's bytes 8-11), that: the bucket's GLBs are Brotli-encoded (#196), so their Content-Length is the compressed size
 * while the body counts decoded bytes, and a kept copy (assetCache.ts) has no length at all. A known total is allocated
 * once and written into as the chunks come (a 30 MB venue isn't held twice on a phone); a body longer than it said is
 * kept whole all the same. The fetch goes through window.fetch (signing, retries, the kept copies), and `signal` stops it.
 */

/** A header that holds the file's whole length: its size, and the length read from it (null: not this kind of file). */
export interface LengthHeader {
  size: number;
  length(head: Uint8Array): number | null;
}

/** A length past this is taken as garbage, not allocated up front (the largest venue is ~35 MB). */
const MAX_TRUSTED_LENGTH = 1 << 30;

/**
 * The bytes of `url`, or null for an HTTP error. `onProgress(loaded, total)` as they arrive (total 0 while unknown;
 * loaded never past a known total), and (n, n) once all n are in.
 */
export async function fetchWithProgress(
  url: string,
  onProgress: (loaded: number, total: number) => void,
  { signal, header }: { signal?: AbortSignal; header?: LengthHeader } = {},
): Promise<ArrayBuffer | null> {
  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) {
    const b = await res.arrayBuffer();
    onProgress(b.byteLength, b.byteLength);
    return b;
  }
  const reader = res.body.getReader();
  let total = header ? 0 : Number(res.headers.get("content-length")) || 0;
  // the chunks while the total isn't known; then one buffer of that length, written as they come
  let parts: Uint8Array[] = [];
  let whole = total && total <= MAX_TRUSTED_LENGTH ? new Uint8Array(total) : null;
  let loaded = 0;
  let headerRead = !header;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (whole && loaded + value.byteLength <= whole.byteLength) whole.set(value, loaded);
    else {
      if (whole) {
        parts = [whole.subarray(0, loaded)]; // longer than it said (an encoded Content-Length): keep it all
        whole = null;
        total = 0;
      }
      parts.push(value);
    }
    loaded += value.byteLength;
    if (!headerRead && loaded >= header!.size) {
      headerRead = true;
      const head = concat(parts, loaded);
      const length = header!.length(head);
      if (length !== null && length >= loaded && length <= MAX_TRUSTED_LENGTH) {
        whole = new Uint8Array(length);
        whole.set(head);
        parts = [];
        total = length;
      } else parts = [head];
    }
    onProgress(total ? Math.min(loaded, total) : loaded, total);
  }
  onProgress(loaded, loaded);
  const out = whole ? whole.subarray(0, loaded) : concat(parts, loaded);
  return (out.byteLength === out.buffer.byteLength ? out.buffer : out.slice().buffer) as ArrayBuffer;
}

function concat(parts: Uint8Array[], length: number): Uint8Array {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

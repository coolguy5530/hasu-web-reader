import * as THREE from "three";
import type { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** A download's bytes so far, of the file's length (0 until known, or for a file that isn't a GLB). */
export interface GlbProgress {
  loaded: number;
  total: number;
}

/** The loadGlbWithProgress downloads under way, by the URL they were asked for. */
const inFlight = new Map<string, GlbProgress>();

/**
 * The GLB downloads under way (a loading bar's): from the call until the last byte is in, so a load that's still going
 * without one is being parsed or set up.
 */
export function glbDownloads(): ReadonlyMap<string, GlbProgress> {
  return inFlight;
}

/** A header's length past this is taken as garbage, not allocated up front (the largest venue is ~35 MB). */
const MAX_TRUSTED_LENGTH = 1 << 30;

/**
 * GLTFLoader.loadAsync for a .glb, with the download's progress in bytes (glbDownloads). FileLoader's own progress
 * can't give it: the bucket's GLBs are Brotli-encoded (#196), so Content-Length is the compressed size while the body
 * counts decoded bytes, and a kept copy (assetCache.ts) has no length at all. A GLB's header holds its whole length
 * (bytes 8-11, glTF 2.0 spec), so the total is exact from the first chunk on. The fetch goes through window.fetch as
 * FileLoader's does (signing, retries, the kept copies).
 */
export async function loadGlbWithProgress(loader: GLTFLoader, url: string): Promise<GLTF> {
  const progress: GlbProgress = { loaded: 0, total: 0 };
  inFlight.set(url, progress);
  let data: ArrayBuffer;
  try {
    data = await download(loader.manager.resolveURL(url), progress);
  } finally {
    if (inFlight.get(url) === progress) inFlight.delete(url);
  }
  return loader.parseAsync(data, THREE.LoaderUtils.extractUrlBase(url));
}

async function download(url: string, progress: GlbProgress): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  // the chunks, until the header's length is known; then one buffer of that length, written as they come
  let parts: Uint8Array[] = [];
  let whole: Uint8Array | null = null;
  let loaded = 0;
  let known = false; // the header has been looked at
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (whole && loaded + value.byteLength <= whole.byteLength) whole.set(value, loaded);
    else {
      if (whole) {
        parts = [whole.subarray(0, loaded)]; // longer than its header says: keep it all, GLTFLoader decides
        whole = null;
        progress.total = 0;
      }
      parts.push(value);
    }
    loaded += value.byteLength;
    progress.loaded = loaded;
    if (!known && loaded >= 12) {
      known = true;
      const head = concat(parts, loaded);
      const view = new DataView(head.buffer, head.byteOffset, 12);
      const length = view.getUint32(8, true);
      if (view.getUint32(0, true) === 0x46546c67 /* "glTF" */ && length >= loaded && length <= MAX_TRUSTED_LENGTH) {
        whole = new Uint8Array(length);
        whole.set(head);
        parts = [];
        progress.total = length;
      } else parts = [head];
    }
  }
  const out = whole ? whole.subarray(0, loaded) : concat(parts, loaded);
  return out.byteLength === out.buffer.byteLength ? (out.buffer as ArrayBuffer) : (out.slice().buffer as ArrayBuffer);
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

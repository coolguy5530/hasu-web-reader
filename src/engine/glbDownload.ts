import * as THREE from "three";
import type { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * GLTFLoader.loadAsync for a .glb, with the download's progress in bytes (a loading bar). FileLoader's own progress
 * can't give it: the bucket's GLBs are Brotli-encoded (#196), so Content-Length is the compressed size while the body
 * counts decoded bytes, and a kept copy (assetCache.ts) has no length at all. A GLB's header holds its whole length
 * (bytes 8-11, glTF 2.0 spec), so the total is exact from the first chunk on; `total` is 0 until then, or for a file
 * that isn't a GLB. The fetch goes through window.fetch as FileLoader's does (signing, retries, the kept copies).
 */
export async function loadGlbWithProgress(
  loader: GLTFLoader,
  url: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<GLTF> {
  const res = await fetch(loader.manager.resolveURL(url));
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const base = THREE.LoaderUtils.extractUrlBase(url);
  if (!res.body) return loader.parseAsync(await res.arrayBuffer(), base);
  const reader = res.body.getReader();
  // the chunks, until the header's length is known; then one buffer of that length, written as they come
  let parts: Uint8Array[] = [];
  let whole: Uint8Array | null = null;
  let loaded = 0;
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (whole && loaded + value.byteLength <= whole.byteLength) whole.set(value, loaded);
    else {
      if (whole) {
        parts = [whole.subarray(0, loaded)]; // longer than its header says: keep it all, GLTFLoader decides
        whole = null;
        total = 0;
      }
      parts.push(value);
    }
    loaded += value.byteLength;
    if (!whole && !total && loaded >= 12 && parts.length) {
      const head = concat(parts, loaded);
      const view = new DataView(head.buffer, head.byteOffset, 12);
      if (view.getUint32(0, true) === 0x46546c67 /* "glTF" */ && view.getUint32(8, true) >= loaded) {
        total = view.getUint32(8, true);
        whole = new Uint8Array(total);
        whole.set(head);
        parts = [];
      } else {
        total = -1; // not a GLB: no total, and no need to look again
        parts = [head];
      }
    }
    onProgress(loaded, Math.max(total, 0));
  }
  const data = whole ? whole.subarray(0, loaded) : concat(parts, loaded);
  return loader.parseAsync(data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer, base);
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

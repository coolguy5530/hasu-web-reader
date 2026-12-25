import * as THREE from "three";
import type { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { fetchWithProgress, type LengthHeader } from "./download";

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

/** A GLB's 12-byte header: magic "glTF", version, then the whole file's length (glTF 2.0 spec). */
const GLB_HEADER: LengthHeader = {
  size: 12,
  length(head) {
    const view = new DataView(head.buffer, head.byteOffset, 12);
    return view.getUint32(0, true) === 0x46546c67 ? view.getUint32(8, true) : null;
  },
};

/**
 * GLTFLoader.loadAsync for a .glb, with the download's progress in bytes (glbDownloads; download.ts reads the total
 * from the GLB's header, as FileLoader's Content-Length can't give it). `signal` stops the download: the promise then
 * rejects with its AbortError, also when it comes while the bytes are parsed.
 */
export async function loadGlbWithProgress(loader: GLTFLoader, url: string, signal?: AbortSignal): Promise<GLTF> {
  const progress: GlbProgress = { loaded: 0, total: 0 };
  inFlight.set(url, progress);
  let data: ArrayBuffer;
  try {
    data = await fetchWithProgress(loader.manager.resolveURL(url), (loaded, total) => {
      progress.loaded = loaded;
      progress.total = total;
    }, { signal, header: GLB_HEADER });
  } finally {
    if (inFlight.get(url) === progress) inFlight.delete(url);
  }
  const gltf = await loader.parseAsync(data, THREE.LoaderUtils.extractUrlBase(url));
  signal?.throwIfAborted(); // let go of while it parsed (parsing can't be stopped): dropped all the same
  return gltf;
}
